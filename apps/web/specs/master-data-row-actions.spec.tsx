import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import MasterDataTable from "@/modules/master-data/MasterDataTable";
import type { MasterDataConfig } from "@/modules/master-data/types";
import { LanguageProvider } from "@/hooks/useLanguage";
import { api } from "@/services/api-client";
import { LOGISTICS_CONFIGS } from "@/modules/master-data/logistics-configs";

jest.mock("@/services/api-client", () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));
jest.mock("@/hooks/useAuth", () => ({
  getActiveCompanyId: () => null,
  getActiveWorkspaceScope: () => "TENANT",
  getActiveOperationalAreaId: () => null,
  getStoredUser: () => ({ userType: "TENANT_ADMIN" }),
  hasPermission: () => true,
}));
jest.mock("@/hooks/useMediaQuery", () => ({ useIsDesktop: () => true }));

const config: MasterDataConfig = {
  key: "test-rate",
  label: "Test Rates",
  singular: "Test Rate",
  apiBase: "/test-rate",
  idKey: "rate_id",
  group: "Test",
  columns: [{ key: "name", label: "Name" }],
  fields: [{ key: "name", label: "Name", type: "text" }],
  rowActions: [
    { key: "submit", labelKey: "lgSubmitForApproval", visible: (r) => r.approval_status === "DRAFT", path: (r) => `/test-rate/${r.rate_id}/submit` },
  ],
};

const renderTable = (c: MasterDataConfig) =>
  render(React.createElement(LanguageProvider, null, React.createElement(MasterDataTable, { config: c })));

describe("MasterDataConfig.rowActions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockResolvedValue({
      data: [
        { rate_id: "r-1", name: "Draft rate", approval_status: "DRAFT", is_active: true },
        { rate_id: "r-2", name: "Approved rate", approval_status: "APPROVED", is_active: true },
      ],
    });
    (api.post as jest.Mock).mockResolvedValue({ data: {} });
  });

  it("offers the action only where visible, posts to its path and reloads the list", async () => {
    renderTable(config);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Draft rate" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Submit for approval" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/test-rate/r-1/submit", {}));
    await waitFor(() => expect((api.get as jest.Mock).mock.calls.length).toBeGreaterThan(1));
  });

  it("does not offer it on a row that is not a draft", async () => {
    renderTable(config);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Approved rate" }));
    await screen.findByRole("menuitem", { name: /View/i });
    expect(screen.queryByRole("menuitem", { name: "Submit for approval" })).toBeNull();
  });

  it("is wired on the Freight Rates master for a DRAFT rate", () => {
    const rate = LOGISTICS_CONFIGS.find((c) => c.key === "freight-rate");
    const action = rate?.rowActions?.[0];
    expect(action?.visible({ approval_status: "DRAFT" })).toBe(true);
    expect(action?.visible({ approval_status: "PENDING" })).toBe(false);
    expect(action?.path({ rate_id: "r-9" })).toBe("/logistics/freight-rate/r-9/submit");
  });
});
