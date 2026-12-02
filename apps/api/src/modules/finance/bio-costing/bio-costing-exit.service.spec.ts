import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { BioCostingExitService } from './bio-costing-exit.service';
import { BioCostingSubjectService } from './bio-costing-subject.service';
import { JournalService } from '../journal/journal.service';

describe('BioCostingExitService.clearOnDeath', () => {
  const queue: unknown[][] = [];
  const chain = (result: unknown[]) => {
    const self: any = { from: () => self, innerJoin: () => self, where: () => self, limit: () => self, orderBy: () => self, then: (ok: any, err: any) => Promise.resolve(result).then(ok, err) };
    return self;
  };
  const db = { select: jest.fn(() => chain(queue.shift() ?? [])) };
  const journals = { createAndPostSystemJournal: jest.fn() };
  const subjects = { forAnimal: jest.fn() };
  let service: BioCostingExitService;

  const animal = { animal_id: 'a1', animal_code: 'DLNA8228', company_id: 'c', nob_id: 'n', lob_id: 'l' };
  // What costs her, as the subject service reports it: her item when it has costing terms, else her profile.
  const profile = { kind: 'PROFILE', code: 'IMP-F', costing_method: 'AMORTIZATION', gl: { accum_amort_gl_id: 'g-accum', acquisition_gl_id: 'g-acq' } };
  const item = { kind: 'ITEM', code: 'GP-Imp-F', costing_method: 'AMORTIZATION', gl: { accum_amort_gl_id: 'i-accum', acquisition_gl_id: 'i-acq' } };

  beforeEach(async () => {
    queue.length = 0; jest.clearAllMocks();
    subjects.forAnimal.mockResolvedValue(profile);
    journals.createAndPostSystemJournal.mockResolvedValue({ journal_id: 'j1', journal_no: 'JE-000030' });
    const moduleRef = await Test.createTestingModule({
      providers: [
        BioCostingExitService,
        { provide: ClsService, useValue: { get: () => db } },
        { provide: JournalService, useValue: journals },
        { provide: BioCostingSubjectService, useValue: subjects },
      ],
    }).compile();
    service = moduleRef.get(BioCostingExitService);
  });

  it('posts Dr accumulated amortisation / Cr acquisition cost for what she was amortised, on the death date and her business line', async () => {
    queue.push([animal], [], [{ total: '-89.9525' }], []); // animal, no earlier clearing, the amortisation rows (stored negative), no closed period
    const r = await service.clearOnDeath('a1', '2026-10-20', 't', 'u1');
    expect(r).toMatchObject({ cleared: 89.9525, journal_no: 'JE-000030' });
    const call = journals.createAndPostSystemJournal.mock.calls[0][0];
    expect(call).toMatchObject({ postingDate: '2026-10-20', sourceDocumentType: 'BIO_ASSET_EXIT', sourceDocumentNo: 'DLNA8228' });
    expect(call.lines).toEqual([
      expect.objectContaining({ glAccountId: 'g-accum', debitAmount: 89.9525, creditAmount: 0, nobId: 'n', lobId: 'l' }),
      expect.objectContaining({ glAccountId: 'g-acq', debitAmount: 0, creditAmount: 89.9525 }),
    ]);
  });

  it('clears against the item\'s own accounts when her item costs her', async () => {
    subjects.forAnimal.mockResolvedValue(item);
    queue.push([animal], [], [{ total: '-40' }], []);
    await service.clearOnDeath('a1', '2026-10-20', 't', 'u1');
    const call = journals.createAndPostSystemJournal.mock.calls[0][0];
    expect(call.description).toContain('GP-Imp-F');
    expect(call.lines).toEqual([
      expect.objectContaining({ glAccountId: 'i-accum', debitAmount: 40 }),
      expect.objectContaining({ glAccountId: 'i-acq', creditAmount: 40 }),
    ]);
  });

  it('does nothing for an animal nothing costs, one costed by fair value, or one never amortised', async () => {
    subjects.forAnimal.mockResolvedValueOnce(null);
    queue.push([animal]);
    expect(await service.clearOnDeath('a1', '2026-10-20', 't')).toEqual({ cleared: 0, reason: 'NO_PROFILE' });
    subjects.forAnimal.mockResolvedValueOnce({ ...profile, costing_method: 'FAIR_VALUE' });
    queue.push([animal]);
    expect(await service.clearOnDeath('a1', '2026-10-20', 't')).toEqual({ cleared: 0, reason: 'NOT_AMORTISED' });
    queue.push([animal], [], [{ total: '0' }]);
    expect(await service.clearOnDeath('a1', '2026-10-20', 't')).toEqual({ cleared: 0, reason: 'NOTHING_AMORTISED' });
    expect(journals.createAndPostSystemJournal).not.toHaveBeenCalled();
  });

  it('clears once only: a retry finds the first journal and posts nothing', async () => {
    queue.push([animal], [{ id: 'j-earlier' }]);
    expect(await service.clearOnDeath('a1', '2026-10-20', 't')).toEqual({ cleared: 0, reason: 'ALREADY_CLEARED' });
    expect(journals.createAndPostSystemJournal).not.toHaveBeenCalled();
  });

  it('will not leave the credit standing silently when what costs her lacks the accounts to clear it', async () => {
    subjects.forAnimal.mockResolvedValue({ ...profile, gl: { ...profile.gl, accum_amort_gl_id: null } });
    queue.push([animal], [], [{ total: '-10' }]);
    await expect(service.clearOnDeath('a1', '2026-10-20', 't')).rejects.toThrow(BadRequestException);
    expect(journals.createAndPostSystemJournal).not.toHaveBeenCalled();
  });

  describe('a fair value animal whose item carries fair value apart from cost (0270)', () => {
    const fv = { kind: 'ITEM', code: 'GP-Loc-F', costing_method: 'FAIR_VALUE', gl: { acquisition_gl_id: 'i-acq', fv_adjustment_gl_id: 'i-fvadj' } };

    it('moves a net gain from the adjustment account into acquisition, so her exit (which credits acquisition with her whole value) leaves both at nil', async () => {
      subjects.forAnimal.mockResolvedValue(fv);
      queue.push([animal], [], [{ total: '130.5' }], []); // animal, no earlier clearing, the fair value rows posted to the adjustment account, no closed period
      const r = await service.clearOnExit('a1', '2026-11-20', 't', 'u1', 'sold');
      expect(r).toMatchObject({ cleared: 130.5, journal_no: 'JE-000030' });
      const call = journals.createAndPostSystemJournal.mock.calls[0][0];
      expect(call).toMatchObject({ postingDate: '2026-11-20', sourceDocumentType: 'BIO_FV_EXIT', sourceDocumentNo: 'DLNA8228' });
      expect(call.description).toContain('on sold');
      expect(call.lines).toEqual([
        expect.objectContaining({ glAccountId: 'i-acq', debitAmount: 130.5, creditAmount: 0, nobId: 'n', lobId: 'l' }),
        expect.objectContaining({ glAccountId: 'i-fvadj', debitAmount: 0, creditAmount: 130.5 }),
      ]);
    });

    it('moves a net loss the other way round', async () => {
      subjects.forAnimal.mockResolvedValue(fv);
      queue.push([animal], [], [{ total: '-42.5' }], []);
      await service.clearOnDeath('a1', '2026-11-20', 't');
      expect(journals.createAndPostSystemJournal.mock.calls[0][0].lines).toEqual([
        expect.objectContaining({ glAccountId: 'i-fvadj', debitAmount: 42.5 }),
        expect.objectContaining({ glAccountId: 'i-acq', creditAmount: 42.5 }),
      ]);
    });

    it('does nothing without an adjustment account (fair value already sits in acquisition), with nothing adjusted, or a second time', async () => {
      subjects.forAnimal.mockResolvedValueOnce({ ...fv, gl: { acquisition_gl_id: 'i-acq', fv_adjustment_gl_id: null } });
      queue.push([animal]);
      expect(await service.clearOnDeath('a1', '2026-11-20', 't')).toEqual({ cleared: 0, reason: 'NOT_AMORTISED' });
      subjects.forAnimal.mockResolvedValueOnce({ ...fv, gl: { acquisition_gl_id: 'i-acq', fv_adjustment_gl_id: 'i-acq' } });
      queue.push([animal]);
      expect(await service.clearOnDeath('a1', '2026-11-20', 't')).toEqual({ cleared: 0, reason: 'NOT_AMORTISED' });
      subjects.forAnimal.mockResolvedValue(fv);
      queue.push([animal], [], [{ total: '0' }]);
      expect(await service.clearOnDeath('a1', '2026-11-20', 't')).toEqual({ cleared: 0, reason: 'NOTHING_ADJUSTED' });
      queue.push([animal], [{ id: 'j-earlier' }]);
      expect(await service.clearOnDeath('a1', '2026-11-20', 't')).toEqual({ cleared: 0, reason: 'ALREADY_CLEARED' });
      expect(journals.createAndPostSystemJournal).not.toHaveBeenCalled();
    });
  });

  it('refuses a death date inside a closed reporting period', async () => {
    queue.push([animal], [], [{ total: '-10' }], [{ period_code: 'P', start_date: '2026-10-01', end_date: '2026-10-31', period_status: 'CLOSED' }]);
    await expect(service.clearOnDeath('a1', '2026-10-20', 't')).rejects.toThrow(/closed/);
    expect(journals.createAndPostSystemJournal).not.toHaveBeenCalled();
  });
});
