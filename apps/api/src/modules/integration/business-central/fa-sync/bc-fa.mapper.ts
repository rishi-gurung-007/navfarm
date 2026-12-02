/**
 * Business Central bio-asset fixed assets (ODataV4 web service "NavfarmBioAssets") as NAVFarm reads them.
 *
 * BBP-2 §1–2: each breeding-animal CATEGORY is a parent FA (GGP-IMP-F … P-LOC-M) and each ANIMAL is a child FA under
 * it, carrying the animal's tattoo. In NAVFarm the category is a costing-profile item (item_master, LIVING_ASSET,
 * bio_costing_method set) and the animal is an animal_register row.
 */

export const BC_FA_SELECT = [
  'No',
  'Description',
  'Parent',
  'Parent_FA_No',
  'Bio_Asset',
  'Bio_Asset_Costing_Method',
  'Residual_Value_Applicable',
  'Useful_Life',
  'Amortization_FV_Start_Date',
  'Amortization_FV_End_Date',
  'Bio_Tracking_Type',
  'FA_Posting_Group',
  'Tattoo_No',
  'FA_Class_Code',
  'FA_Subclass_Code',
  'FA_Location_Code',
  'Acquired',
] as const;

export type BcBioAsset = {
  '@odata.etag'?: string;
  No: string;
  Description?: string;
  Parent?: boolean;
  Parent_FA_No?: string;
  Bio_Asset?: boolean;
  Bio_Asset_Costing_Method?: string; // option; values not published yet (blank on UAT)
  Residual_Value_Applicable?: string; // option ("Yes"/"No" expected; blank on UAT)
  Useful_Life?: number; // months (BBP-2: 36 female, 18 male)
  Amortization_FV_Start_Date?: string;
  Amortization_FV_End_Date?: string;
  Bio_Tracking_Type?: string;
  FA_Posting_Group?: string;
  Tattoo_No?: string;
  FA_Class_Code?: string;
  FA_Subclass_Code?: string;
  FA_Location_Code?: string;
  Acquired?: boolean;
};

export type BcDeprBook = {
  FA_No: string;
  Depreciation_Book_Code?: string;
  FA_Posting_Group?: string;
  Depreciation_Method?: string;
  Depreciation_Starting_Date?: string;
  BookValue?: number;
};

export interface BioAssetFromBc {
  faNo: string;
  description: string;
  isParent: boolean;
  parentFaNo: string | null;
  costingMethod: 'AMORTIZATION' | 'FAIR_VALUE' | null;
  residualApplicable: boolean | null;
  usefulLifeMonths: number | null;
  startDate: string | null;
  endDate: string | null;
  postingGroup: string | null;
  classCode: string | null;
  subclassCode: string | null;
  locationCode: string | null;
  tattooNo: string | null;
  acquired: boolean;
  etag: string | null;
}

const text = (v: unknown, max = 100): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

const date = (v: unknown): string | null => {
  const t = text(v, 10);
  return t && !t.startsWith('0001') ? t : null;
};

/** "Amortization" / "Fair Value" (whatever the exact option caption) → NAVFarm's bio_costing_method. */
export function bcCostingMethod(v: unknown): 'AMORTIZATION' | 'FAIR_VALUE' | null {
  const t = (text(v, 40) ?? '').toUpperCase();
  if (t.startsWith('AMORT')) return 'AMORTIZATION';
  if (t.startsWith('FAIR')) return 'FAIR_VALUE';
  return null;
}

/** "Yes"/"No" option (or a Boolean) → true/false; blank → unknown. */
export function bcYesNo(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  const t = (text(v, 10) ?? '').toUpperCase();
  if (t === 'YES' || t === 'TRUE') return true;
  if (t === 'NO' || t === 'FALSE') return false;
  return null;
}

/** "GGP-Imp-F", "ggp imp f" → "GGP-IMP-F" (the form NAVFarm's profile item codes use). */
export const categoryKey = (v: unknown): string | null => {
  const t = text(v, 60);
  return t ? t.toUpperCase().replace(/[\s_]+/g, '-') : null;
};

export function mapBcBioAsset(v: BcBioAsset): BioAssetFromBc {
  const life = typeof v.Useful_Life === 'number' && v.Useful_Life > 0 ? v.Useful_Life : null;
  return {
    faNo: text(v.No, 20) ?? String(v.No ?? ''),
    description: text(v.Description, 100) ?? '',
    isParent: !!v.Parent,
    parentFaNo: text(v.Parent_FA_No, 20),
    costingMethod: bcCostingMethod(v.Bio_Asset_Costing_Method),
    residualApplicable: bcYesNo(v.Residual_Value_Applicable),
    usefulLifeMonths: life,
    startDate: date(v.Amortization_FV_Start_Date),
    endDate: date(v.Amortization_FV_End_Date),
    postingGroup: text(v.FA_Posting_Group, 20),
    classCode: text(v.FA_Class_Code, 20),
    subclassCode: text(v.FA_Subclass_Code, 20),
    locationCode: text(v.FA_Location_Code, 20),
    tattooNo: text(v.Tattoo_No, 50),
    acquired: !!v.Acquired,
    etag: text(v['@odata.etag'], 200),
  };
}
