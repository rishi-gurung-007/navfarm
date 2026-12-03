/**
 * Item card > Fair value rates (TDD Item Card, Fair Value Setup). Lists the item's dated rates, adds a new dated one through the API, never edits an old one, and
 * is read-only for a user without the edit permission.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FairValueRatesDialog, {
  fairValueOf,
  pricedWeightOf,
} from '../src/modules/master-data/FairValueRatesDialog';
import { api } from '../src/services/api-client';
import * as auth from '../src/hooks/useAuth';

jest.mock('../src/services/api-client', () => ({
  api: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../src/hooks/useLanguage', () => ({
  useLanguage: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars?.value ? `${key}:${vars.value}` : key,
  }),
}));
jest.mock('../src/hooks/useAuth', () => ({
  getStoredUser: () => ({ userId: 'u1', userType: 'TENANT_ADMIN' }),
  hasPermission: jest.fn(() => true),
}));
jest.mock('../src/components/ui/toast', () => ({
  showToast: { success: jest.fn(), error: jest.fn() },
}));

/** The weight basis is one dropdown (the shared Select, backed by a native select for forms and tests). */
const pickBasis = (value: string) =>
  fireEvent.change(document.getElementById('fvr-basis-native')!, {
    target: { value },
  });

const rate = {
  rate_id: 'r1',
  effective_from: '2026-04-01',
  age_week_from: 0,
  expected_weight_kg: '120.000',
  price_per_kg: '2.050000',
  costs_to_sell_pct: null,
};
const later = {
  rate_id: 'r2',
  effective_from: '2026-07-01',
  age_week_from: 0,
  expected_weight_kg: '150.000',
  price_per_kg: '3.600000',
  costs_to_sell_pct: '5.00',
};

describe('FairValueRatesDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (auth.hasPermission as jest.Mock).mockReturnValue(true);
    (api.get as jest.Mock).mockResolvedValue({ data: [later, rate] });
    (api.post as jest.Mock).mockResolvedValue({ data: [later, rate] });
  });

  it("works a rate's fair value the way the engine does: weight x price, less costs to sell", () => {
    expect(fairValueOf(120, 2.05, null)).toBe(246);
    expect(fairValueOf(150, 3.6, 5)).toBe(513);
  });

  it('prices the CDM weight when a CDM-based rate gives a dressing %, as the engine does', () => {
    expect(pricedWeightOf(76.9, true, 62)).toBeCloseTo(47.678, 6);
    expect(fairValueOf(76.9, 2.09, null, true, 62)).toBe(99.647);
    expect(fairValueOf(150, 2.05, null, true, null)).toBe(307.5); // no dressing %: weight as typed
    expect(fairValueOf(150, 2.05, null, false, 62)).toBe(307.5); // not CDM-based: the % is ignored
  });

  it('turns live weight into CDM with the dressing % on the Live -> CDM basis, shows the working, and sends it', async () => {
    render(<FairValueRatesDialog itemId="item-1" open onClose={() => {}} />);
    await screen.findByText('2026-07-01');
    expect(
      screen.queryByLabelText('fvrDressing', { selector: 'input' }),
    ).toBeNull();
    pickBasis('DRESSING');
    fireEvent.change(screen.getByLabelText('fvrWeightLive'), {
      target: { value: '76.9' },
    });
    fireEvent.change(screen.getByLabelText('fvrPriceCdm'), {
      target: { value: '2.09' },
    });
    const add = screen.getByRole('button', {
      name: 'fvrAdd',
    }) as HTMLButtonElement;
    expect(add.disabled).toBe(true); // this basis needs the dressing %
    expect(screen.getByText('fvrNeedDressing')).toBeTruthy();
    fireEvent.change(
      screen.getByLabelText('fvrDressing', { selector: 'input' }),
      { target: { value: '62' } },
    );
    expect(screen.getByTestId('fvr-calc').textContent).toContain(
      '76.9 kg × 62% = 47.678 kg CDM × 2.09',
    );
    expect(screen.getByTestId('fvr-calc').textContent).toContain('99.65');
    fireEvent.click(add);
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect((api.post as jest.Mock).mock.calls[0][1]).toMatchObject({
      expected_weight_kg: 76.9,
      price_per_kg: 2.09,
      cdm_based: true,
      dressing_pct: 62,
    });
  });

  it('takes the weight as CDM on the CDM basis, with no dressing %', async () => {
    render(<FairValueRatesDialog itemId="item-1" open onClose={() => {}} />);
    await screen.findByText('2026-07-01');
    pickBasis('CDM');
    expect(
      screen.queryByLabelText('fvrDressing', { selector: 'input' }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText('fvrWeightCdm'), {
      target: { value: '47.678' },
    });
    fireEvent.change(screen.getByLabelText('fvrPriceCdm'), {
      target: { value: '2.09' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'fvrAdd' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const body = (api.post as jest.Mock).mock.calls[0][1];
    expect(body).toMatchObject({ expected_weight_kg: 47.678, cdm_based: true });
    expect(body.dressing_pct).toBeUndefined();
  });

  it("lists the item's rates with their fair value", async () => {
    render(
      <FairValueRatesDialog
        itemId="item-1"
        itemCode="GP-Loc-F"
        open
        onClose={() => {}}
      />,
    );
    expect(await screen.findByText('2026-07-01')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/bio-costing/items/item-1/rates');
    expect(screen.getByText('246.00')).toBeTruthy();
    expect(screen.getByText('513.00')).toBeTruthy();
  });

  it('adds a dated rate through the API and shows what the API answers', async () => {
    render(<FairValueRatesDialog itemId="item-1" open onClose={() => {}} />);
    await screen.findByText('2026-07-01');
    const add = screen.getByRole('button', {
      name: 'fvrAdd',
    }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('fvrWeightLive'), {
      target: { value: '150' },
    });
    fireEvent.change(screen.getByLabelText('fvrPriceLive'), {
      target: { value: '3.6' },
    });
    fireEvent.change(screen.getByLabelText('fvrCosts', { selector: 'input' }), {
      target: { value: '5' },
    });
    expect(screen.getByTestId('fvr-calc').textContent).toBe(
      'fvrCalcTitle150 kg × 3.6 = 540.00 − 5% = 513.00',
    );
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect((api.post as jest.Mock).mock.calls[0][0]).toBe(
      '/bio-costing/items/item-1/rates',
    );
    expect((api.post as jest.Mock).mock.calls[0][1]).toMatchObject({
      expected_weight_kg: 150,
      price_per_kg: 3.6,
      costs_to_sell_pct: 5,
      age_week_from: 0,
      cdm_based: false,
    });
  });

  it('says a fair value run is refused when there is no rate', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [] });
    render(<FairValueRatesDialog itemId="item-1" open onClose={() => {}} />);
    expect(await screen.findByText('fvrEmpty')).toBeTruthy();
  });

  it('is read-only without the edit permission', async () => {
    (auth.hasPermission as jest.Mock).mockReturnValue(false);
    render(<FairValueRatesDialog itemId="item-1" open onClose={() => {}} />);
    await screen.findByText('2026-07-01');
    expect(screen.queryByRole('button', { name: 'fvrAdd' })).toBeNull();
  });
});
