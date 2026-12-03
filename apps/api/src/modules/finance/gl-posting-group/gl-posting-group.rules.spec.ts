import {
  accountRoleConflicts,
  accountsContradictingGroup,
  accountsOfKind,
  changedAccounts,
  groupFitsItem,
  itemColumnsFromGroup,
  lockedAccountChanges,
  missingForMethod,
  validateGroup,
} from './gl-posting-group.rules';

const bio = {
  kind: 'BIOLOGICAL',
  group_code: 'G1',
  asset_gl_id: 'A',
  accum_amort_gl_id: 'B',
  amort_expense_gl_id: 'C',
  writeoff_gl_id: 'W',
  fv_gain_gl_id: null,
  fv_loss_gl_id: null,
};

describe('posting group rules', () => {
  it('refuses an account in two roles when one of them is cost, accumulated amortization or fair value adjustment (JE-000154)', () => {
    const accum = {
      account_id: 'ACC',
      field: 'accum_amort_gl_id' as const,
      where: 'item GGP-IMP-M',
    };
    // GGP-IMP-MALE as it was first saved: the item's accumulated account as the acquisition account.
    expect(
      accountRoleConflicts(
        'BIOLOGICAL',
        { asset_gl_id: 'ACC' },
        [accum],
        (id) => (id === 'ACC' ? '150210' : id),
      ),
    ).toEqual([
      'Acquisition cost account: 150210 is already the accumulated amortization account of item GGP-IMP-M. An account holds one of cost, accumulated amortization or fair value adjustment; choose another.',
    ]);
    // The same account in the same role elsewhere is fine (two items carried in one acquisition account).
    expect(
      accountRoleConflicts('BIOLOGICAL', { asset_gl_id: 'A' }, [
        { account_id: 'A', field: 'asset_gl_id', where: 'item X' },
      ]),
    ).toEqual([]);
    // Profit and loss accounts may be shared among themselves, in the group and elsewhere.
    expect(
      accountRoleConflicts(
        'BIOLOGICAL',
        { asset_gl_id: 'A', fv_gain_gl_id: 'P', fv_loss_gl_id: 'P' },
        [
          {
            account_id: 'P',
            field: 'writeoff_gl_id',
            where: 'posting group G2',
          },
        ],
      ),
    ).toEqual([]);
    // Inside one group: accumulated amortization as the adjustment account, reported once.
    expect(
      accountRoleConflicts(
        'BIOLOGICAL',
        { asset_gl_id: 'A', accum_amort_gl_id: 'B', fv_adjustment_gl_id: 'B' },
        [],
      ),
    ).toHaveLength(1);
    // Another item's acquisition account as this group's fair value adjustment account.
    expect(
      accountRoleConflicts(
        'BIOLOGICAL',
        { asset_gl_id: 'A', fv_adjustment_gl_id: 'C' },
        [{ account_id: 'C', field: 'asset_gl_id', where: 'item GP-LOC-M' }],
      ),
    ).toHaveLength(1);
    expect(
      accountRoleConflicts('INVENTORY', { inventory_gl_id: 'ACC' }, [accum]),
    ).toEqual([]);
  });

  it('keeps the fair value adjustment account apart from the acquisition account, copies it to the item, and lets it be named once on a charged group (0270)', () => {
    expect(
      validateGroup('BIOLOGICAL', 'G', 'n', {
        asset_gl_id: 'A',
        fv_adjustment_gl_id: 'A',
      }),
    ).toEqual([
      'The fair value adjustment account must be a different account from the acquisition cost account, or be left empty.',
    ]);
    expect(
      validateGroup('BIOLOGICAL', 'G', 'n', {
        asset_gl_id: 'A',
        fv_adjustment_gl_id: 'F',
      }),
    ).toEqual([]);
    expect(
      validateGroup('INVENTORY', 'G', 'n', {
        inventory_gl_id: 'I',
        fv_adjustment_gl_id: 'F',
      }),
    ).toEqual([
      'Fair value adjustment account does not belong on a INVENTORY group.',
    ]);
    expect(
      itemColumnsFromGroup({ ...bio, fv_adjustment_gl_id: 'F' }),
    ).toMatchObject({
      bio_fv_adjustment_gl_id: 'F',
      bio_acquisition_gl_id: 'A',
    });
    expect(
      lockedAccountChanges({ fv_adjustment_gl_id: null }, [
        'fv_adjustment_gl_id',
      ]),
    ).toEqual([]); // named for the first time
    expect(
      lockedAccountChanges({ fv_adjustment_gl_id: 'F' }, [
        'fv_adjustment_gl_id',
      ]),
    ).toEqual(['fv_adjustment_gl_id']); // changed once named
    expect(
      lockedAccountChanges({ fv_adjustment_gl_id: null }, [
        'asset_gl_id',
        'fv_adjustment_gl_id',
      ]),
    ).toEqual(['asset_gl_id']);
  });

  it('a biological group needs the asset account; an inventory group the inventory account', () => {
    expect(validateGroup('BIOLOGICAL', 'G', 'n', {})).toEqual([
      'A biological group needs the acquisition cost account.',
    ]);
    expect(validateGroup('INVENTORY', 'G', 'n', {})).toEqual([
      'An inventory group needs the inventory account.',
    ]);
    expect(
      validateGroup('INVENTORY', 'G', 'n', { inventory_gl_id: 'I' }),
    ).toEqual([]);
  });
  it("refuses the other kind's accounts, a missing code and name, and an unknown kind", () => {
    expect(
      validateGroup('INVENTORY', 'G', 'n', {
        inventory_gl_id: 'I',
        asset_gl_id: 'A',
      }),
    ).toEqual([
      'Acquisition cost account does not belong on a INVENTORY group.',
    ]);
    expect(validateGroup('BIOLOGICAL', ' ', '', { asset_gl_id: 'A' })).toEqual([
      'Enter a group code.',
      'Enter a group name.',
    ]);
    expect(validateGroup('X', 'G', 'n', {})).toEqual([
      'Group Type must be Biological or Inventory.',
    ]);
  });
  it('clears the accounts of the other kind', () => {
    expect(
      accountsOfKind('INVENTORY', { inventory_gl_id: 'I', asset_gl_id: 'A' }),
    ).toMatchObject({ inventory_gl_id: 'I', asset_gl_id: null });
  });
  it('a method needs its accounts on the group', () => {
    expect(
      missingForMethod('AMORTIZATION', { ...bio, accum_amort_gl_id: null }),
    ).toEqual(['accum_amort_gl_id']);
    expect(missingForMethod('FAIR_VALUE', bio)).toEqual(['fv_gain_gl_id']);
    expect(missingForMethod(null, {})).toEqual([]);
  });
  it('a group fits an item of its kind with the accounts its method needs', () => {
    expect(
      groupFitsItem(bio, {
        is_biological_asset: true,
        bio_costing_method: 'AMORTIZATION',
      }),
    ).toBeNull();
    expect(
      groupFitsItem(bio, {
        is_biological_asset: true,
        bio_costing_method: 'FAIR_VALUE',
      }),
    ).toMatch(/fair value gain account/);
    expect(groupFitsItem(bio, { is_biological_asset: false })).toMatch(
      /biological group; a stock item needs an inventory group/,
    );
    expect(
      groupFitsItem(
        { kind: 'INVENTORY', group_code: 'I1', inventory_gl_id: 'I' },
        { is_biological_asset: true },
      ),
    ).toMatch(/inventory group; a biological item/);
  });
  it('copies a group to the item columns by kind', () => {
    expect(itemColumnsFromGroup(bio)).toMatchObject({
      bio_acquisition_gl_id: 'A',
      bio_accum_amort_gl_id: 'B',
      bio_fv_gain_loss_gl_id: null,
      bio_writeoff_gl_id: 'W',
    });
    expect(
      itemColumnsFromGroup({
        kind: 'INVENTORY',
        inventory_gl_id: 'I',
        cogs_gl_id: null,
      }),
    ).toEqual({ inventory_gl_account: 'I', cogs_gl_account: null });
  });
  it('finds accounts sent that contradict the group, treating blank as null', () => {
    expect(
      accountsContradictingGroup(bio, {
        bio_acquisition_gl_id: 'A',
        bio_fv_gain_loss_gl_id: '',
      }),
    ).toEqual([]);
    expect(
      accountsContradictingGroup(bio, { bio_acquisition_gl_id: 'Z' }),
    ).toEqual(['bio_acquisition_gl_id']);
  });
  it('lists the accounts a save changes', () => {
    expect(
      changedAccounts(bio, {
        asset_gl_id: 'A',
        accum_amort_gl_id: 'X',
        fv_gain_gl_id: '',
      }),
    ).toEqual(['accum_amort_gl_id']);
  });
});
