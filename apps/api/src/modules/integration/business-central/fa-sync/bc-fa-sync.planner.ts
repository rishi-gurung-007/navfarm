import { type BcBioAsset, type BcDeprBook, type BioAssetFromBc, categoryKey, mapBcBioAsset } from './bc-fa.mapper';

/** A NAVFarm costing profile (item_master LIVING_ASSET with bio_costing_method), extension_config parsed. */
export interface NavfarmProfile {
  item_id: string;
  item_code: string;
  item_name: string;
  bio_costing_method: string | null;
  bio_useful_life_months: number | null;
  bio_residual_rule: string | null;
  bio_gender: string | null;
  extension_config: Record<string, unknown> | null;
}

/** A NAVFarm breeding animal still on the farm. */
export interface NavfarmAnimal {
  animal_id: string;
  animal_code: string;
  rfid_tag: string | null;
  item_id: string | null;
  book_value: string | null;
}

/** What NAVFarm keeps on the profile item, under extension_config.bcFa. */
export interface BcFaProfileLink {
  source: 'BC';
  faNo: string;
  matchedBy: string;
  postingGroup: string | null;
  subclassCode: string | null;
  costingMethod: string | null;
  usefulLifeMonths: number | null;
  residualApplicable: boolean | null;
  etag: string | null;
  syncedAt?: string;
}

export type Difference = { field: string; navfarm: unknown; bc: unknown };

export interface ParentResult {
  faNo: string;
  description: string;
  profileItemId: string | null;
  profileCode: string | null;
  matchedBy: string | null;
  differences: Difference[];
  link: BcFaProfileLink | null;
  linkChanged: boolean;
}

export interface ChildResult {
  faNo: string;
  parentFaNo: string | null;
  tattooNo: string | null;
  animalId: string | null;
  animalCode: string | null;
  bcBookValue: number | null;
  navfarmBookValue: number | null;
  bookValueDifference: number | null;
  depreciationMethod: string | null;
  issues: string[];
}

export interface FaSyncPlan {
  fetched: number;
  parents: ParentResult[];
  children: ChildResult[];
  /** Bio FAs that are neither a category (parent) nor under one. */
  unclassified: Array<{ faNo: string; description: string }>;
  /** NAVFarm breeding animals no BC child FA points at. */
  animalsWithoutFa: Array<{ animalCode: string; profileCode: string | null }>;
  issues: string[];
  counts: {
    parents: number;
    parentsLinked: number;
    parentsUnmatched: number;
    parentsWithDifferences: number;
    children: number;
    childrenMatched: number;
    childrenUnmatched: number;
    bookValueMismatches: number;
    animalsWithoutFa: number;
    unclassified: number;
  };
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const faLinkOf = (p: { extension_config: Record<string, unknown> | null }): BcFaProfileLink | null => {
  const l = p.extension_config?.bcFa as BcFaProfileLink | undefined;
  return l && l.source === 'BC' ? l : null;
};

/** BC wants Manual depreciation on bio assets: NAVFarm computes amortisation, BC must not compute its own. */
const isManual = (method: string | null | undefined) => (method ?? '').toUpperCase().startsWith('MANUAL');

/**
 * Pure: matches BC bio FAs to NAVFarm profiles and animals and says where they disagree. No database, no HTTP.
 *
 * Parent → profile: the first of FA Subclass, FA Posting Group, FA No. or Description whose category key equals a
 * profile's item code (GGP-IMP-F …) or name. Child → animal: BC Tattoo No. equals the animal's code or RFID tag.
 */
export function planFaSync(
  assets: BcBioAsset[],
  profiles: NavfarmProfile[],
  animals: NavfarmAnimal[],
  deprBooks: BcDeprBook[] = [],
  options: { bookValueTolerance?: number } = {},
): FaSyncPlan {
  const tolerance = options.bookValueTolerance ?? 0.01;
  const mapped = assets.map(mapBcBioAsset);
  const issues: string[] = [];

  const profileByKey = new Map<string, NavfarmProfile>();
  for (const p of profiles) {
    for (const k of [categoryKey(p.item_code), categoryKey(p.item_name)]) if (k && !profileByKey.has(k)) profileByKey.set(k, p);
  }
  const bookByFa = new Map(deprBooks.map((b) => [b.FA_No.toUpperCase(), b]));

  // ---------- parents: categories ↔ costing profiles ----------
  const parents: ParentResult[] = [];
  const profileOfParent = new Map<string, NavfarmProfile | null>();
  for (const fa of mapped.filter((a) => a.isParent)) {
    const tries: Array<[string, string | null]> = [
      ['FA Subclass', fa.subclassCode],
      ['FA Posting Group', fa.postingGroup],
      ['FA No.', fa.faNo],
      ['Description', fa.description],
    ];
    let profile: NavfarmProfile | null = null;
    let matchedBy: string | null = null;
    for (const [label, value] of tries) {
      const k = categoryKey(value);
      if (k && profileByKey.has(k)) {
        profile = profileByKey.get(k)!;
        matchedBy = label;
        break;
      }
    }
    profileOfParent.set(fa.faNo.toUpperCase(), profile);
    if (!profile) {
      parents.push({ faNo: fa.faNo, description: fa.description, profileItemId: null, profileCode: null, matchedBy: null, differences: [], link: null, linkChanged: false });
      continue;
    }
    const differences: Difference[] = [];
    if (fa.costingMethod && fa.costingMethod !== profile.bio_costing_method) {
      differences.push({ field: 'costing method', navfarm: profile.bio_costing_method, bc: fa.costingMethod });
    }
    if (fa.usefulLifeMonths != null && fa.usefulLifeMonths !== num(profile.bio_useful_life_months)) {
      differences.push({ field: 'useful life (months)', navfarm: profile.bio_useful_life_months, bc: fa.usefulLifeMonths });
    }
    if (fa.residualApplicable != null) {
      const navfarmResidual = !!profile.bio_residual_rule && profile.bio_residual_rule !== 'NONE';
      if (navfarmResidual !== fa.residualApplicable) {
        differences.push({ field: 'residual value applicable', navfarm: navfarmResidual, bc: fa.residualApplicable });
      }
    }
    const link: BcFaProfileLink = {
      source: 'BC',
      faNo: fa.faNo,
      matchedBy: matchedBy!,
      postingGroup: fa.postingGroup,
      subclassCode: fa.subclassCode,
      costingMethod: fa.costingMethod,
      usefulLifeMonths: fa.usefulLifeMonths,
      residualApplicable: fa.residualApplicable,
      etag: fa.etag,
    };
    const old = faLinkOf(profile);
    const { syncedAt: _ignored, ...oldComparable } = (old ?? {}) as BcFaProfileLink;
    parents.push({
      faNo: fa.faNo,
      description: fa.description,
      profileItemId: profile.item_id,
      profileCode: profile.item_code,
      matchedBy,
      differences,
      link,
      linkChanged: JSON.stringify(oldComparable) !== JSON.stringify(link),
    });
  }

  // ---------- children: animals ↔ child FAs ----------
  const animalByTag = new Map<string, NavfarmAnimal>();
  for (const a of animals) {
    for (const k of [a.animal_code, a.rfid_tag]) if (k && !animalByTag.has(k.toUpperCase())) animalByTag.set(k.toUpperCase(), a);
  }
  const profileById = new Map(profiles.map((p) => [p.item_id, p]));
  const children: ChildResult[] = [];
  const matchedAnimals = new Set<string>();
  const unclassified: Array<{ faNo: string; description: string }> = [];
  for (const fa of mapped.filter((a) => !a.isParent)) {
    if (!fa.parentFaNo) {
      unclassified.push({ faNo: fa.faNo, description: fa.description });
      continue;
    }
    const childIssues: string[] = [];
    const animal = fa.tattooNo ? animalByTag.get(fa.tattooNo.toUpperCase()) ?? null : null;
    if (!fa.tattooNo) childIssues.push('No Tattoo No. on the BC fixed asset.');
    else if (!animal) childIssues.push(`No NAVFarm animal with code or RFID ${fa.tattooNo}.`);
    if (animal) {
      matchedAnimals.add(animal.animal_id);
      const parentProfile = profileOfParent.get(fa.parentFaNo.toUpperCase());
      if (parentProfile && animal.item_id && parentProfile.item_id !== animal.item_id) {
        childIssues.push(
          `Category differs: BC parent ${fa.parentFaNo} is ${parentProfile.item_code}, NAVFarm has ${profileById.get(animal.item_id)?.item_code ?? 'another profile'}.`,
        );
      }
    }
    const book = bookByFa.get(fa.faNo.toUpperCase());
    if (book && !isManual(book.Depreciation_Method)) {
      childIssues.push(`Depreciation method is ${book.Depreciation_Method}; bio assets need Manual (NAVFarm calculates amortisation).`);
    }
    const bcValue = num(book?.BookValue);
    const nfValue = animal ? num(animal.book_value) : null;
    const diff = bcValue != null && nfValue != null ? Math.round((nfValue - bcValue) * 100) / 100 : null;
    if (diff != null && Math.abs(diff) > tolerance) childIssues.push(`Book value differs by ${diff} (NAVFarm ${nfValue}, BC ${bcValue}).`);
    children.push({
      faNo: fa.faNo,
      parentFaNo: fa.parentFaNo,
      tattooNo: fa.tattooNo,
      animalId: animal?.animal_id ?? null,
      animalCode: animal?.animal_code ?? null,
      bcBookValue: bcValue,
      navfarmBookValue: nfValue,
      bookValueDifference: diff,
      depreciationMethod: book?.Depreciation_Method ?? null,
      issues: childIssues,
    });
  }

  const bioProfileIds = new Set(profiles.map((p) => p.item_id));
  const animalsWithoutFa = animals
    .filter((a) => a.item_id && bioProfileIds.has(a.item_id) && !matchedAnimals.has(a.animal_id))
    .map((a) => ({ animalCode: a.animal_code, profileCode: profileById.get(a.item_id!)?.item_code ?? null }));

  if (!mapped.some((a) => a.isParent)) issues.push('Business Central has no parent bio-asset FA (category) yet — create one per category (BBP-2 §1).');
  if (unclassified.length) issues.push(`${unclassified.length} bio FA(s) are neither a category nor under one (no Parent FA No.).`);
  const unmatchedProfiles = profiles.filter((p) => !parents.some((r) => r.profileItemId === p.item_id));
  if (unmatchedProfiles.length && mapped.some((a) => a.isParent)) {
    issues.push(`No BC category FA for NAVFarm profile(s): ${unmatchedProfiles.map((p) => p.item_code).join(', ')}.`);
  }

  return {
    fetched: assets.length,
    parents,
    children,
    unclassified,
    animalsWithoutFa,
    issues,
    counts: {
      parents: parents.length,
      parentsLinked: parents.filter((p) => p.profileItemId).length,
      parentsUnmatched: parents.filter((p) => !p.profileItemId).length,
      parentsWithDifferences: parents.filter((p) => p.differences.length).length,
      children: children.length,
      childrenMatched: children.filter((c) => c.animalId).length,
      childrenUnmatched: children.filter((c) => !c.animalId).length,
      bookValueMismatches: children.filter((c) => c.bookValueDifference != null && Math.abs(c.bookValueDifference) > tolerance).length,
      animalsWithoutFa: animalsWithoutFa.length,
      unclassified: unclassified.length,
    },
  };
}

export type { BioAssetFromBc };
