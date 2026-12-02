import { readBusinessCentralConfig } from '../business-central.config';
import { type BcBioAsset, bcCostingMethod, bcYesNo, categoryKey, mapBcBioAsset } from './bc-fa.mapper';
import { type NavfarmAnimal, type NavfarmProfile, planFaSync } from './bc-fa-sync.planner';

// The one bio FA live in SandboxUAT on 25 Nov 2026: a test record with blank options and 0001-01-01 dates.
const uatAsset: BcBioAsset = {
  '@odata.etag': 'W/"JzE5OzkwMDAyMTU5NzU4NTY2MzMxNzExOzAwOyc="',
  No: 'FA000090',
  Description: 'LEARIG INCINERATOR',
  Parent: false,
  Parent_FA_No: '',
  Bio_Asset: true,
  Bio_Asset_Costing_Method: ' ',
  Residual_Value_Applicable: ' ',
  Useful_Life: 0,
  Amortization_FV_Start_Date: '0001-01-01',
  Amortization_FV_End_Date: '0001-01-01',
  Bio_Tracking_Type: ' ',
  FA_Posting_Group: 'PE',
  Tattoo_No: '',
  FA_Class_Code: 'PE',
  FA_Subclass_Code: 'PE',
  FA_Location_Code: 'ADMIN',
  Acquired: true,
};

const parent = (over: Partial<BcBioAsset> = {}): BcBioAsset => ({
  No: 'FA000100',
  Description: 'GP Imported Female',
  Parent: true,
  Bio_Asset: true,
  Bio_Asset_Costing_Method: 'Amortization',
  Residual_Value_Applicable: 'Yes',
  Useful_Life: 36,
  FA_Posting_Group: 'BIO-GP-IMP-F',
  FA_Subclass_Code: 'GP-IMP-F',
  ...over,
});
const child = (over: Partial<BcBioAsset> = {}): BcBioAsset => ({
  No: 'FA000101',
  Description: 'Sow PF-SOW-01',
  Parent: false,
  Parent_FA_No: 'FA000100',
  Bio_Asset: true,
  Tattoo_No: 'PIG-2024-0001',
  ...over,
});

// NAVFarm profiles and animals as on nf_devco.
const profiles: NavfarmProfile[] = [
  { item_id: 'p-gp-imp-f', item_code: 'GP-IMP-F', item_name: 'GP-Imp-F', bio_costing_method: 'AMORTIZATION', bio_useful_life_months: 36, bio_residual_rule: 'WEIGHT_X_PRICE', bio_gender: 'F', extension_config: null },
  { item_id: 'p-gp-loc-f', item_code: 'GP-LOC-F', item_name: 'GP-Loc-F', bio_costing_method: 'FAIR_VALUE', bio_useful_life_months: 36, bio_residual_rule: 'NONE', bio_gender: 'F', extension_config: null },
];
const animals: NavfarmAnimal[] = [
  { animal_id: 'a1', animal_code: 'PIG-2024-0001', rfid_tag: 'PF-SOW-01', item_id: 'p-gp-imp-f', book_value: '560.3929' },
  { animal_id: 'a2', animal_code: 'PIG-2025-0001', rfid_tag: 'PF-GILT-01', item_id: 'p-gp-loc-f', book_value: '352.5000' },
];

describe('bc-fa.mapper', () => {
  it('reads BC option captions tolerantly and treats blanks and 0001-01-01 as unknown', () => {
    expect(bcCostingMethod('Amortization')).toBe('AMORTIZATION');
    expect(bcCostingMethod('Fair Value')).toBe('FAIR_VALUE');
    expect(bcCostingMethod(' ')).toBeNull();
    expect([bcYesNo('Yes'), bcYesNo('No'), bcYesNo(' '), bcYesNo(true)]).toEqual([true, false, null, true]);
    expect(categoryKey('GGP Imp_F')).toBe('GGP-IMP-F');
    expect(mapBcBioAsset(uatAsset)).toMatchObject({ costingMethod: null, residualApplicable: null, usefulLifeMonths: null, startDate: null, tattooNo: null, parentFaNo: null });
  });
});

describe('planFaSync', () => {
  it('reports the UAT state: no category FAs yet, and one bio FA under no category', () => {
    const plan = planFaSync([uatAsset], profiles, animals);
    expect(plan.unclassified).toEqual([{ faNo: 'FA000090', description: 'LEARIG INCINERATOR' }]);
    expect(plan.issues[0]).toMatch(/no parent bio-asset FA \(category\) yet/);
    expect(plan.counts.animalsWithoutFa).toBe(2);
  });

  it('links a parent FA to the costing profile by FA Subclass and finds no differences when they agree', () => {
    const plan = planFaSync([parent()], profiles, animals);
    expect(plan.parents[0]).toMatchObject({ profileCode: 'GP-IMP-F', matchedBy: 'FA Subclass', differences: [], linkChanged: true });
    expect(plan.parents[0].link).toMatchObject({ source: 'BC', faNo: 'FA000100', costingMethod: 'AMORTIZATION', usefulLifeMonths: 36, residualApplicable: true });
  });

  it('reports — never applies — costing differences between BC and NAVFarm', () => {
    const plan = planFaSync([parent({ Bio_Asset_Costing_Method: 'Fair Value', Useful_Life: 24, Residual_Value_Applicable: 'No' })], profiles, animals);
    expect(plan.parents[0].differences.map((d) => d.field)).toEqual(['costing method', 'useful life (months)', 'residual value applicable']);
  });

  it('falls back to Description when Subclass and Posting Group do not match a profile', () => {
    const plan = planFaSync([parent({ FA_Subclass_Code: 'BIO', FA_Posting_Group: 'BIO', No: 'FA9', Description: 'GP-Loc-F' })], profiles, animals);
    expect(plan.parents[0]).toMatchObject({ profileCode: 'GP-LOC-F', matchedBy: 'Description' });
  });

  it('a link already stored and unchanged is not rewritten', () => {
    const first = planFaSync([parent()], profiles, animals).parents[0].link!;
    const linked = profiles.map((p) => (p.item_id === 'p-gp-imp-f' ? { ...p, extension_config: { bcFa: { ...first, syncedAt: '2026-11-25 10:00:00' } } } : p));
    expect(planFaSync([parent()], linked, animals).parents[0].linkChanged).toBe(false);
  });

  it('matches a child FA to the animal by tattoo (code or RFID) and reconciles book value and depreciation method', () => {
    const plan = planFaSync([parent(), child()], profiles, animals, [
      { FA_No: 'FA000101', Depreciation_Book_Code: 'TRIPLE C', Depreciation_Method: 'Straight-Line', BookValue: 500 },
    ]);
    const c = plan.children[0];
    expect(c).toMatchObject({ animalCode: 'PIG-2024-0001', bcBookValue: 500, navfarmBookValue: 560.3929, bookValueDifference: 60.39 });
    expect(c.issues.join(' ')).toMatch(/bio assets need Manual/);
    expect(c.issues.join(' ')).toMatch(/Book value differs by 60.39/);
    expect(plan.counts).toMatchObject({ childrenMatched: 1, bookValueMismatches: 1, animalsWithoutFa: 1 });

    const byRfid = planFaSync([parent(), child({ Tattoo_No: 'pf-sow-01' })], profiles, animals);
    expect(byRfid.children[0].animalCode).toBe('PIG-2024-0001');
  });

  it('flags a child whose BC category differs from the animal’s NAVFarm profile, and an unknown tattoo', () => {
    const plan = planFaSync([parent(), child({ Tattoo_No: 'PF-GILT-01' }), child({ No: 'FA000102', Tattoo_No: 'NOPE' })], profiles, animals);
    expect(plan.children[0].issues[0]).toMatch(/Category differs: BC parent FA000100 is GP-IMP-F, NAVFarm has GP-LOC-F/);
    expect(plan.children[1].issues[0]).toMatch(/No NAVFarm animal with code or RFID NOPE/);
  });

  it('defaults to the NavfarmBioAssets service and the TRIPLE C book', () => {
    expect(readBusinessCentralConfig({}).fa).toMatchObject({ service: 'NavfarmBioAssets', deprBookService: 'NavfarmFADeprBooks', depreciationBook: 'TRIPLE C', scheduleEnabled: false });
  });
});
