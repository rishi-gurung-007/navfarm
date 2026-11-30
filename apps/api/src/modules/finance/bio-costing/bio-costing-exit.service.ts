import { BadRequestException, Injectable } from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { and, eq, lte, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import { assertPostingPeriodOpen } from '../../../common/period-close';
import { JournalService } from '../journal/journal.service';
import { BioCostingSubjectService } from './bio-costing-subject.service';
import type { CostingSubject } from './bio-costing-subject';
import { bioEventCondition, bioEventsCondition } from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
export const EXIT_JOURNAL_TYPE = 'BIO_ASSET_EXIT';
/** The once-only journal that moves an animal's fair value from the adjustment account back into her acquisition account when she leaves (0270). */
export const FV_EXIT_JOURNAL_TYPE = 'BIO_FV_EXIT';

export type ClearResult =
  | { cleared: number; journal_no: string; journal_id: string }
  | { cleared: 0; reason: 'NO_PROFILE' | 'NOT_AMORTISED' | 'NOTHING_AMORTISED' | 'ALREADY_CLEARED' | 'NOTHING_ADJUSTED' };

/**
 * What an animal's exit does to the accumulated-amortisation account (bio-asset costing, Phase 4).
 *
 * BBP S.NO.7, a breeding asset that dies: "Debit: Mortality / Impairment Loss, Debit: Accumulated Amortization, where applicable,
 * Credit: Respective Biological Asset Acquisition Cost". The death journal the batch already posts is the loss leg; this is the
 * accumulated-amortisation leg: Dr accumulated amortisation / Cr acquisition cost, for what the animal has been amortised to date.
 * Without it the credit the runs built up stays in the account for an animal that is gone. The entry leaves the net asset as it was
 * (the contra and the gross fall together); the loss on the acquisition cost itself waits for the registration posting (D8).
 *
 * A sale, cull or slaughter clears the same accumulated amortisation the same way (`clearOnExit`), and the animal's own exit then posts its
 * proceeds and its gain or loss (AnimalService.dispose). BBP S.NO.8 also allows the amortisation to be reversed to the transfer date, or cleared
 * against cost of sales, depending on the route; that choice is Finance's and is not built, so every exit clears it against the asset.
 */
@Injectable()
export class BioCostingExitService {
  constructor(private readonly cls: ClsService, private readonly journals: JournalService, private readonly subjects: BioCostingSubjectService) {}

  private get db(): MySql2Database<typeof schema> {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db) throw new Error('Tenant database connection context not established.');
    return db;
  }

  async clearOnDeath(animalId: string, deathDate: string, tenantId: string, userId?: string): Promise<ClearResult> {
    return this.clearOnExit(animalId, deathDate, tenantId, userId, 'death');
  }

  /** Clears what an animal has been amortised to the day she leaves, however she leaves (a death, a sale, a cull, a slaughter). Once only. */
  async clearOnExit(animalId: string, exitDate: string, tenantId: string, userId?: string, how = 'exit'): Promise<ClearResult> {
    const deathDate = exitDate;
    const [animal] = await this.db.select().from(schema.animalRegister)
      .where(and(eq(schema.animalRegister.animal_id, animalId), eq(schema.animalRegister.tenant_id, tenantId))).limit(1);
    // What costs her: her item when it has costing terms, else the profile she carries (NO_PROFILE then names "nothing costs her").
    const subject = animal ? await this.subjects.forAnimal(animalId) : null;
    if (!animal || !subject) return { cleared: 0, reason: 'NO_PROFILE' };
    if (subject.costing_method === 'FAIR_VALUE') return this.clearFairValue(animal, subject, deathDate, tenantId, userId, how);
    if (subject.costing_method !== 'AMORTIZATION') return { cleared: 0, reason: 'NOT_AMORTISED' };

    // Once only: a second call (a retry) finds the first journal and does nothing.
    const [done] = await this.db.select({ id: schema.journalHeader.journal_id }).from(schema.journalHeader).where(and(
      eq(schema.journalHeader.source_document_type, EXIT_JOURNAL_TYPE), eq(schema.journalHeader.source_document_no, animal.animal_code),
      eq(schema.journalHeader.status, 'POSTED'), eq(schema.journalHeader.company_id, animal.company_id))).limit(1);
    if (done) return { cleared: 0, reason: 'ALREADY_CLEARED' };

    const [sum] = await this.db.select({ total: sql<string>`COALESCE(SUM(${schema.bioAssetLedger.cost_amount}), 0)` }).from(schema.bioAssetLedger).where(and(
      eq(schema.bioAssetLedger.animal_id, animalId), bioEventCondition(schema.bioAssetLedger, 'AMORTIZATION'), lte(schema.bioAssetLedger.posting_date, deathDate)));
    const amortised = r4(-Number(sum?.total ?? 0)); // the ledger holds charges as negatives
    if (amortised < 0.005) return { cleared: 0, reason: 'NOTHING_AMORTISED' };
    const accumGl = subject.gl.accum_amort_gl_id;
    const acquisitionGl = subject.gl.acquisition_gl_id;
    if (!accumGl || !acquisitionGl) {
      throw new BadRequestException(`Item ${subject.code} has amortised ${animal.animal_code} but lacks the accumulated-amortisation or acquisition-cost GL account to clear it.`);
    }
    await assertPostingPeriodOpen(this.db, { tenantId, companyId: animal.company_id, postingDate: deathDate });

    const journal = await this.journals.createAndPostSystemJournal({
      tenantId, companyId: animal.company_id, postingDate: deathDate, sourceDocumentType: EXIT_JOURNAL_TYPE, sourceDocumentNo: animal.animal_code,
      description: `Accumulated amortization cleared on ${how} - ${animal.animal_code} (${subject.code})`, userId,
      lines: [
        { glAccountId: accumGl, debitAmount: amortised, creditAmount: 0, nobId: animal.nob_id, lobId: animal.lob_id, description: `Clear accumulated amortization ${animal.animal_code}` },
        { glAccountId: acquisitionGl, debitAmount: 0, creditAmount: amortised, nobId: animal.nob_id, lobId: animal.lob_id, description: `Clear accumulated amortization ${animal.animal_code}` },
      ],
    }) as { journal_id: string; journal_no: string };
    return { cleared: amortised, journal_no: journal.journal_no, journal_id: journal.journal_id };
  }
  /**
   * The fair value leg of an exit (0270). A fair value item that names an adjustment account carries an animal's cost in the acquisition account and her
   * fair value adjustments apart from it (BBP-2 S.NO.1, S.NO.5). Her exit (the death, sale, cull or conversion journal) takes her whole carrying value out
   * of the acquisition account, so what the runs left in the adjustment account is moved back into it here: Dr acquisition / Cr adjustment for a net gain,
   * the other way round for a net loss. The net asset does not change and nothing reaches profit or loss; whether fair value is reversed to cost on exit
   * (BBP-2 S.NO.8) or kept as the deemed cost (IAS 41) is Finance's open decision and is not made here.
   *
   * Only what was posted to the adjustment account is moved: the runs record the account they posted to (bio_costing_run.fv_asset_gl_id), and a run
   * posted before the item named one (or one later reversed, whose ledger rows cancel) contributes nothing. Once only.
   */
  private async clearFairValue(
    animal: typeof schema.animalRegister.$inferSelect, subject: CostingSubject,
    exitDate: string, tenantId: string, userId: string | undefined, how: string,
  ): Promise<ClearResult> {
    const adjustmentGl = subject.gl.fv_adjustment_gl_id;
    const acquisitionGl = subject.gl.acquisition_gl_id;
    if (!adjustmentGl || adjustmentGl === acquisitionGl) return { cleared: 0, reason: 'NOT_AMORTISED' };

    const [done] = await this.db.select({ id: schema.journalHeader.journal_id }).from(schema.journalHeader).where(and(
      eq(schema.journalHeader.source_document_type, FV_EXIT_JOURNAL_TYPE), eq(schema.journalHeader.source_document_no, animal.animal_code),
      eq(schema.journalHeader.status, 'POSTED'), eq(schema.journalHeader.company_id, animal.company_id))).limit(1);
    if (done) return { cleared: 0, reason: 'ALREADY_CLEARED' };

    const L = schema.bioAssetLedger;
    const [sum] = await this.db.select({ total: sql<string>`COALESCE(SUM(${L.cost_amount}), 0)` }).from(L)
      .innerJoin(schema.bioCostingRun, eq(schema.bioCostingRun.run_id, L.run_id))
      .where(and(eq(L.animal_id, animal.animal_id), bioEventCondition(L, 'FAIR_VALUE_ADJMT'), lte(L.posting_date, exitDate),
        eq(schema.bioCostingRun.fv_asset_gl_id, adjustmentGl)));
    const net = r4(Number(sum?.total ?? 0)); // a gain is positive on the ledger
    if (Math.abs(net) < 0.005) return { cleared: 0, reason: 'NOTHING_ADJUSTED' };
    if (!acquisitionGl) throw new BadRequestException(`Item ${subject.code} carries fair value for ${animal.animal_code} but names no acquisition-cost account to move it into.`);
    await assertPostingPeriodOpen(this.db, { tenantId, companyId: animal.company_id, postingDate: exitDate });

    const amount = Math.abs(net);
    const [debitGl, creditGl] = net > 0 ? [acquisitionGl, adjustmentGl] : [adjustmentGl, acquisitionGl];
    const description = `Fair value adjustment moved to cost on ${how} - ${animal.animal_code} (${subject.code})`;
    const journal = await this.journals.createAndPostSystemJournal({
      tenantId, companyId: animal.company_id, postingDate: exitDate, sourceDocumentType: FV_EXIT_JOURNAL_TYPE, sourceDocumentNo: animal.animal_code, description, userId,
      lines: [
        { glAccountId: debitGl, debitAmount: amount, creditAmount: 0, nobId: animal.nob_id, lobId: animal.lob_id, description },
        { glAccountId: creditGl, debitAmount: 0, creditAmount: amount, nobId: animal.nob_id, lobId: animal.lob_id, description },
      ],
    }) as { journal_id: string; journal_no: string };
    return { cleared: net, journal_no: journal.journal_no, journal_id: journal.journal_id };
  }
}
