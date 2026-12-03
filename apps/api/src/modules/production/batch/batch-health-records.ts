import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../../core/database/schema';
import {
  batchScopeConditions,
  type FarmScope,
} from '../../../common/farm-scope';

/**
 * The Mortality & Health page's register, read across every batch the user may see.
 *
 * The page used to fetch the first 10 batches of the list and read each one's transactions, so a company with more
 * batches showed none of the deaths in the rest: Highveld (236 batches, 389 deaths in 169 of them) showed 0. One query
 * over the user's scope replaces that, and litter lots are in it, because a piglet that dies before weaning is a death
 * the herd's health register has to show.
 */

/** The batches in the register: this company's, inside the user's farm, company and line-of-business scope. */
export function healthBatchConditions(
  companyId: string,
  tenantId: string,
  scope: FarmScope,
): SQL[] {
  return [
    eq(schema.batchHeader.tenant_id, tenantId),
    eq(schema.batchHeader.company_id, companyId),
    isNull(schema.batchHeader.deleted_at),
    ...batchScopeConditions(scope),
  ];
}

/**
 * Deaths, and consumption that is a treatment: a row with treatment detail, a medicine or vaccine, or a dose measured
 * in ML or DOSES. Feed consumption, by far most rows, stays out.
 */
export function healthRecordsQuery(
  db: MySql2Database<any>,
  companyId: string,
  tenantId: string,
  scope: FarmScope,
) {
  return db
    .select({
      transaction_id: schema.batchTransaction.transaction_id,
      batch_id: schema.batchTransaction.batch_id,
      batch_no: schema.batchHeader.batch_no,
      transaction_date: schema.batchTransaction.transaction_date,
      transaction_type: schema.batchTransaction.transaction_type,
      quantity: schema.batchTransaction.quantity,
      uom: schema.batchTransaction.uom,
      remarks: schema.batchTransaction.remarks,
      animal_id: schema.batchTransaction.animal_id,
      item_name: schema.itemMaster.item_name,
      item_code: schema.itemMaster.item_code,
      animal_rfid_tag: schema.animalRegister.rfid_tag,
      animal_code: schema.animalRegister.animal_code,
      created_by_name: schema.userMaster.full_name,
      pen_location_name: schema.locationMaster.location_name,
      cause_of_death: schema.batchMortalityDetail.cause_of_death,
      post_mortem_notes: schema.batchMortalityDetail.post_mortem_notes,
      disposal_method: schema.batchMortalityDetail.disposal_method,
      diagnosis: schema.batchTreatmentDetail.diagnosis,
      route: schema.batchTreatmentDetail.route,
      withdrawal_days: schema.batchTreatmentDetail.withdrawal_days,
      veterinarian: schema.batchTreatmentDetail.veterinarian,
    })
    .from(schema.batchTransaction)
    .innerJoin(
      schema.batchHeader,
      eq(schema.batchTransaction.batch_id, schema.batchHeader.batch_id),
    )
    .leftJoin(
      schema.itemMaster,
      eq(schema.batchTransaction.item_id, schema.itemMaster.item_id),
    )
    .leftJoin(
      schema.animalRegister,
      eq(schema.batchTransaction.animal_id, schema.animalRegister.animal_id),
    )
    .leftJoin(
      schema.userMaster,
      eq(schema.batchTransaction.created_by, schema.userMaster.user_id),
    )
    .leftJoin(
      schema.batchMortalityDetail,
      eq(
        schema.batchTransaction.transaction_id,
        schema.batchMortalityDetail.transaction_id,
      ),
    )
    .leftJoin(
      schema.batchTreatmentDetail,
      eq(
        schema.batchTransaction.transaction_id,
        schema.batchTreatmentDetail.transaction_id,
      ),
    )
    .leftJoin(
      schema.locationMaster,
      eq(
        schema.batchMortalityDetail.location_id,
        schema.locationMaster.location_id,
      ),
    )
    .where(
      and(
        ...healthBatchConditions(companyId, tenantId, scope),
        // A reversed row is the record of what was posted, not part of the batch's activity.
        isNull(schema.batchTransaction.reversed_at),
        or(
          eq(schema.batchTransaction.transaction_type, 'MORTALITY'),
          and(
            eq(schema.batchTransaction.transaction_type, 'CONSUMPTION'),
            or(
              isNotNull(schema.batchTreatmentDetail.transaction_id),
              inArray(schema.itemMaster.item_type, ['MEDICINE', 'VACCINE']),
              inArray(schema.batchTransaction.uom, ['ML', 'DOSES']),
            ),
          ),
        ),
      ),
    )
    .orderBy(sql`${schema.batchTransaction.transaction_date} DESC`);
}

/** The head the same batches opened with: the mortality rate's denominator. */
export function healthOpeningHeadQuery(
  db: MySql2Database<any>,
  companyId: string,
  tenantId: string,
  scope: FarmScope,
) {
  return db
    .select({
      opening_head: sql<string>`COALESCE(SUM(${schema.batchHeader.opening_quantity}), 0)`,
    })
    .from(schema.batchHeader)
    .where(and(...healthBatchConditions(companyId, tenantId, scope)));
}
