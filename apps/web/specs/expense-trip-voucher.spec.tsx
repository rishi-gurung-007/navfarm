import React from "react";
import { render, screen } from "@testing-library/react";
import ExpensePanel from "../src/components/console/expenses/expense-panel";
import { api } from "../src/services/api-client";

jest.mock("../src/services/api-client", () => ({ api: { get: jest.fn(), post: jest.fn() } }));
jest.mock("../src/hooks/useLanguage", () => ({ useLanguage: () => ({ t: (key: string) => key }) }));
jest.mock("../src/hooks/useAuth", () => ({ getActiveCompanyId: () => "co-1" }));

const rows = [
  { expense_id: "e-1", document_no: "EXV000001", posting_date: "2026-12-01", amount: "-406.00", status: "SUBMITTED", journal_id: null, journal_no: null },
  { expense_id: "e-2", document_no: "EXV000002", posting_date: "2026-12-01", amount: "-214.00", status: "REJECTED", journal_id: "j-stale", journal_no: "JV-000001" },
  { expense_id: "e-3", document_no: "EXV000003", posting_date: "2026-12-01", amount: "-100.00", status: "POSTED", journal_id: "j-3", journal_no: "JV-000003" },
];

describe("ExpensePanel trip vouchers (Logistics Phase 4)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockImplementation((url: string) => {
      if (url.startsWith("/expense-documents/locations")) return Promise.resolve({ data: { farms: [], sheds: [] } });
      if (url.startsWith("/expense-documents/expense")) return Promise.resolve({ data: rows });
      return Promise.resolve({ data: [] });
    });
  });

  it("links a journal only on a posted voucher, never on a submitted or rejected one", async () => {
    render(<ExpensePanel docType="EXPENSE" posts={true} mayCreate={false} />);
    await screen.findByText("EXV000001");
    expect(screen.getByText("SUBMITTED")).toBeTruthy();
    expect(screen.getByText("REJECTED")).toBeTruthy();
    expect(screen.queryByText("JV-000001")).toBeNull();
    expect(screen.getByText("JV-000003")).toBeTruthy();
  });
});
