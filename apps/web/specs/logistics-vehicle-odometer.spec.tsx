import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MasterDataTable from '@/modules/master-data/MasterDataTable';
import type { MasterDataConfig } from '@/modules/master-data/types';
import { LOGISTICS_CONFIGS } from '@/modules/master-data/logistics-configs';
import { LanguageProvider } from '@/hooks/useLanguage';
import { api } from '@/services/api-client';

/**
 * Logistics Phase 5: a returned trip and a completed work order change a truck's odometer, so a vehicle form opened
 * before then must not write its old reading back. The form sends the odometer only when the user changed it.
 */
jest.mock('@/services/api-client', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));
jest.mock('@/hooks/useAuth', () => ({
  getActiveCompanyId: () => null,
  getActiveWorkspaceScope: () => 'TENANT',
  getActiveOperationalAreaId: () => null,
  getActiveOperationalArea: () => null,
  getStoredUser: () => ({ userType: 'TENANT_ADMIN' }),
  hasPermission: () => true,
}));
jest.mock('@/hooks/useMediaQuery', () => ({ useIsDesktop: () => true }));

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});

const vehicle = LOGISTICS_CONFIGS.find((c) => c.key === 'vehicle') as MasterDataConfig;
const row = {
  vehicle_id: 'v-1', registration_no: 'VER-T01', vehicle_type: 'BULK_FEED', ownership: 'OWN', capacity_kg: '30000.00',
  odometer_km: '50000.0', remarks: 'Blue cab', status: 'AVAILABLE', is_active: true,
};

async function editAndSave(change: () => void) {
  (api.get as jest.Mock).mockImplementation(async (url: string) => (url.startsWith('/logistics/vehicle') ? [row] : []));
  (api.put as jest.Mock).mockResolvedValue({});
  render(
    <LanguageProvider>
      <MasterDataTable config={vehicle} />
    </LanguageProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for VER-T01' }));
  fireEvent.click(await screen.findByText('Edit'));
  await screen.findByRole('button', { name: 'Update' });
  change();
  fireEvent.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  return (api.put as jest.Mock).mock.calls[0][1] as Record<string, unknown>;
}

describe('vehicle odometer on edit', () => {
  beforeEach(() => jest.clearAllMocks());

  it('leaves the odometer out of a save that did not change it', async () => {
    const payload = await editAndSave(() =>
      fireEvent.change(screen.getByLabelText(/Remarks/), { target: { value: 'New tyres' } }));
    expect(payload).toMatchObject({ remarks: 'New tyres' });
    expect(payload).not.toHaveProperty('odometer_km');
  });

  it('sends a corrected odometer, even a lower one', async () => {
    const payload = await editAndSave(() =>
      fireEvent.change(screen.getByLabelText(/Odometer KM/), { target: { value: '49000' } }));
    expect(payload).toMatchObject({ odometer_km: 49000 });
  });
});
