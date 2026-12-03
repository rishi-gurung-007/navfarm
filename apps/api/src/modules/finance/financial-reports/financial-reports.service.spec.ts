import { Test, TestingModule } from '@nestjs/testing';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { FinancialReportsService } from './financial-reports.service';
import { ClsService } from 'nestjs-cls';
import { FARM_SCOPE_KEY, FarmScope } from '../../../common/farm-scope';
import { bioCodesOfEvent } from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';

describe('FinancialReportsService', () => {
  let service: FinancialReportsService;

  const mockDbSelect = jest.fn();

  const mockDb = {
    select: mockDbSelect,
  };

  beforeEach(async () => {
    mockDbSelect.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FinancialReportsService,
        {
          provide: ClsService,
          useValue: {
            get: jest.fn().mockReturnValue(mockDb),
          },
        },
      ],
    }).compile();

    service = module.get<FinancialReportsService>(FinancialReportsService);
  });

  describe('getBiologicalAssetRollForward', () => {
    let itemAcquisitionRows: unknown[] = [];
    beforeEach(() => {
      itemAcquisitionRows = [];
    });
    // Bio-asset costing, Phase 6: the by-profile query (ledger joined to animal and profile) and, when runs exist, the run journal lines.
    // the ledger rows with her animal and her item (two left joins)
    const breakdownRows = (rows: unknown[] = []) => ({
      from: jest.fn().mockReturnValue({
        leftJoin: jest.fn().mockReturnValue({
          leftJoin: jest
            .fn()
            .mockReturnValue({ where: jest.fn().mockResolvedValue(rows) }),
        }),
      }),
    });
    const runJournalLines = (rows: unknown[] = []) => ({
      from: jest.fn().mockReturnValue({
        innerJoin: jest.fn().mockReturnValue({
          innerJoin: jest
            .fn()
            .mockReturnValue({ where: jest.fn().mockResolvedValue(rows) }),
        }),
      }),
    });
    it('counts a goods receipt of animals only for the part not yet registered (each registered animal has her own ACQUISITION row)', async () => {
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            orderBy: jest.fn().mockResolvedValue([
              {
                entry_id: 'p-1',
                ...bioCodesOfEvent('PURCHASE'),
                document_type: 'GOODS_RECEIPT',
                posting_date: '2026-01-05',
                cost_amount: '1700.0000',
                quantity: '2.0000',
                remaining_quantity: '0.0000',
                batch_id: null,
                animal_id: null,
              },
              {
                entry_id: 'a-1',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2026-01-05',
                cost_amount: '850.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-1',
              },
              {
                entry_id: 'a-2',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2026-01-05',
                cost_amount: '850.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-2',
              },
              {
                entry_id: 'p-2',
                ...bioCodesOfEvent('PURCHASE'),
                document_type: 'GOODS_RECEIPT',
                posting_date: '2026-01-06',
                cost_amount: '1200.0000',
                quantity: '2.0000',
                remaining_quantity: '1.0000',
                batch_id: null,
                animal_id: null,
              },
              {
                entry_id: 'a-3',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2026-01-06',
                cost_amount: '600.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-3',
              },
            ]),
          }),
        }),
      });
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                groupBy: jest.fn().mockResolvedValue([]),
              }),
            }),
          }),
        }),
      });
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(itemAcquisitionRows),
        }),
      }); // the costed items' own acquisition accounts
      mockDbSelect.mockReturnValueOnce(breakdownRows());
      const res = await service.getBiologicalAssetRollForward(
        'tenant-1',
        'comp-1',
        '2026-01-01',
        '2026-12-31',
      );
      // 2 x 850 registered + 600 registered + the one animal of the second receipt still to register (600) = 2 900, not 4 600
      expect(res.movements.acquisitions).toBe(2900);
      expect(res.closingCarryingValue).toBe(2900);
      expect(res.assetTypeBreakdown).toEqual({
        batchCarryingValue: 600,
        animalCarryingValue: 2300,
      });
    });

    it('computes opening value, movements, closing value, and GL reconciliation', async () => {
      // 1. Mock bio_asset_ledger query
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            orderBy: jest.fn().mockResolvedValue([
              // Prior period entry (Opening)
              {
                entry_id: 'e-1',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2025-12-01',
                cost_amount: '10000.0000',
                quantity: '10.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              // Current period entries (Movements)
              {
                entry_id: 'e-2',
                ...bioCodesOfEvent('CONSUMPTION'),
                posting_date: '2026-02-15',
                cost_amount: '2500.0000',
                quantity: '10.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              {
                entry_id: 'e-3',
                ...bioCodesOfEvent('AMORTIZATION'),
                posting_date: '2026-03-31',
                cost_amount: '-500.0000',
                quantity: '10.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              {
                entry_id: 'e-4',
                ...bioCodesOfEvent('TRANSFORMATION'),
                posting_date: '2026-05-20',
                cost_amount: '-3000.0000',
                quantity: '-3.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              {
                entry_id: 'e-5',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2026-04-01',
                cost_amount: '3500.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-1',
              },
            ]),
          }),
        }),
      });

      // 2. Mock GL journal account balances
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                groupBy: jest.fn().mockResolvedValue([
                  {
                    gl_account_id: 'gl-1050',
                    account_code: '1050',
                    account_name: 'Biological Assets - Pre-mature',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '12500.0000',
                    total_credit: '0.0000',
                  },
                ]),
              }),
            }),
          }),
        }),
      });

      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(itemAcquisitionRows),
        }),
      }); // the costed items' own acquisition accounts
      mockDbSelect.mockReturnValueOnce(breakdownRows());

      const res = await service.getBiologicalAssetRollForward(
        'tenant-1',
        'comp-1',
        '2026-01-01',
        '2026-12-31',
      );

      expect(res.openingCarryingValue).toBe(10000);
      expect(res.movements.growthCapitalization).toBe(2500);
      expect(res.movements.amortization).toBe(-500);
      expect(res.movements.harvestTransfers).toBe(-3000);
      expect(res.movements.acquisitions).toBe(3500);
      expect(res.movements.netMovement).toBe(2500); // 2500 - 500 - 3000 + 3500
      expect(res.closingCarryingValue).toBe(12500); // 10000 + 2500
      expect(res.glReconciliation.totalGlBalance).toBe(12500);
      expect(res.glReconciliation.isReconciled).toBe(true);
      expect(res.assetTypeBreakdown.batchCarryingValue).toBe(9000);
      expect(res.assetTypeBreakdown.animalCarryingValue).toBe(3500);
    });

    it("counts each costed item's own acquisition account (not 1050/1060) in the GL it reconciles to, or the herd reads as a variance", async () => {
      itemAcquisitionRows = [{ id: 'gl-item' }];
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            orderBy: jest.fn().mockResolvedValue([
              {
                entry_id: 'e-1',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2026-03-01',
                cost_amount: '850.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-1',
              },
              {
                entry_id: 'e-2',
                ...bioCodesOfEvent('AMORTIZATION'),
                posting_date: '2026-04-30',
                cost_amount: '-50.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-1',
              },
            ]),
          }),
        }),
      });
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                groupBy: jest.fn().mockResolvedValue([
                  {
                    gl_account_id: 'gl-item',
                    account_code: '1103',
                    account_name: 'GP-Imp-F Acquisition Cost',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '850.0000',
                    total_credit: '0.0000',
                  },
                  {
                    gl_account_id: 'gl-1065',
                    account_code: '1065',
                    account_name: 'Accumulated Amortisation - Bio Assets',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '0.0000',
                    total_credit: '50.0000',
                  },
                  {
                    gl_account_id: 'gl-cash',
                    account_code: '1010',
                    account_name: 'Cash',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '999.0000',
                    total_credit: '0.0000',
                  },
                ]),
              }),
            }),
          }),
        }),
      });
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(itemAcquisitionRows),
        }),
      });
      mockDbSelect.mockReturnValueOnce(breakdownRows());
      const res = await service.getBiologicalAssetRollForward(
        'tenant-1',
        'comp-1',
        '2026-01-01',
        '2026-12-31',
      );
      expect(res.closingCarryingValue).toBe(800);
      expect(
        res.glReconciliation.glAccounts.map((a: any) => a.account_code).sort(),
      ).toEqual(['1065', '1103']); // not Cash
      expect(res.glReconciliation.isReconciled).toBe(true);
    });

    it("counts each amortised item's own accumulated amortisation account (V1.3: one per item, not 1065) in the GL it reconciles to", async () => {
      itemAcquisitionRows = [{ id: 'gl-item', accum: 'gl-item-accum' }];
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            orderBy: jest.fn().mockResolvedValue([
              {
                entry_id: 'e-1',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2026-03-01',
                cost_amount: '850.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-1',
              },
              {
                entry_id: 'e-2',
                ...bioCodesOfEvent('AMORTIZATION'),
                posting_date: '2026-04-30',
                cost_amount: '-50.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-1',
              },
            ]),
          }),
        }),
      });
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                groupBy: jest.fn().mockResolvedValue([
                  {
                    gl_account_id: 'gl-item',
                    account_code: '1103',
                    account_name: 'GP-Imp-F Acquisition Cost',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '850.0000',
                    total_credit: '0.0000',
                  },
                  {
                    gl_account_id: 'gl-item-accum',
                    account_code: '1123',
                    account_name: 'GP-Imp-F Accumulated Amortization',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '0.0000',
                    total_credit: '50.0000',
                  },
                  {
                    gl_account_id: 'gl-cash',
                    account_code: '1010',
                    account_name: 'Cash',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '999.0000',
                    total_credit: '0.0000',
                  },
                ]),
              }),
            }),
          }),
        }),
      });
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(itemAcquisitionRows),
        }),
      });
      mockDbSelect.mockReturnValueOnce(breakdownRows());
      const res = await service.getBiologicalAssetRollForward(
        'tenant-1',
        'comp-1',
        '2026-01-01',
        '2026-12-31',
      );
      expect(
        res.glReconciliation.glAccounts.map((a: any) => a.account_code).sort(),
      ).toEqual(['1103', '1123']);
      expect(res.glReconciliation.isReconciled).toBe(true);
    });

    it("counts the accumulated amortisation account in the GL it reconciles to, since the ledger's carrying value is net of the amortisation", async () => {
      // 1. Mock bio_asset_ledger query
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            orderBy: jest.fn().mockResolvedValue([
              // Prior period entry (Opening)
              {
                entry_id: 'e-1',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2025-12-01',
                cost_amount: '10000.0000',
                quantity: '10.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              // Current period entries (Movements)
              {
                entry_id: 'e-2',
                ...bioCodesOfEvent('CONSUMPTION'),
                posting_date: '2026-02-15',
                cost_amount: '2500.0000',
                quantity: '10.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              {
                entry_id: 'e-3',
                ...bioCodesOfEvent('AMORTIZATION'),
                posting_date: '2026-03-31',
                cost_amount: '-500.0000',
                quantity: '10.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              {
                entry_id: 'e-4',
                ...bioCodesOfEvent('TRANSFORMATION'),
                posting_date: '2026-05-20',
                cost_amount: '-3000.0000',
                quantity: '-3.0000',
                batch_id: 'batch-1',
                animal_id: null,
              },
              {
                entry_id: 'e-5',
                ...bioCodesOfEvent('ACQUISITION'),
                posting_date: '2026-04-01',
                cost_amount: '3500.0000',
                quantity: '1.0000',
                batch_id: null,
                animal_id: 'animal-1',
              },
            ]),
          }),
        }),
      });

      // 2. Mock GL journal account balances
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                groupBy: jest.fn().mockResolvedValue([
                  {
                    gl_account_id: 'gl-1050',
                    account_code: '1050',
                    account_name: 'Biological Assets - Pre-mature',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '13000.0000',
                    total_credit: '0.0000',
                  },
                  {
                    gl_account_id: 'gl-1065',
                    account_code: '1065',
                    account_name: 'Accumulated Amortisation - Bio Assets',
                    account_type: 'ASSET',
                    parent_account_id: null,
                    total_debit: '0.0000',
                    total_credit: '500.0000',
                  },
                ]),
              }),
            }),
          }),
        }),
      });

      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(itemAcquisitionRows),
        }),
      }); // the costed items' own acquisition accounts
      mockDbSelect.mockReturnValueOnce(breakdownRows());

      const res = await service.getBiologicalAssetRollForward(
        'tenant-1',
        'comp-1',
        '2026-01-01',
        '2026-12-31',
      );

      expect(res.closingCarryingValue).toBe(12500);
      expect(
        res.glReconciliation.glAccounts.map((a: any) => a.account_code).sort(),
      ).toEqual(['1050', '1065']);
      expect(res.glReconciliation.totalGlBalance).toBe(12500); // 13000 - 500
      expect(res.glReconciliation.isReconciled).toBe(true);
    });

    it('excludes another LOB on the selected farm and marks GL reconciliation unavailable', async () => {
      let capturedLedgerWhere: any;
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn((condition) => {
            capturedLedgerWhere = condition;
            return { orderBy: jest.fn().mockResolvedValue([]) };
          }),
        }),
      });

      mockDbSelect.mockReturnValueOnce(breakdownRows());
      const scopedService = await serviceWithScope({
        farmId: 'farm-1',
        restricted: true,
        companyId: 'comp-1',
        lobId: 'lob-piggery',
      });

      const res = await scopedService.getBiologicalAssetRollForward(
        'tenant-1',
        'comp-1',
        '2026-01-01',
        '2026-12-31',
      );

      const rendered = new MySqlDialect().sqlToQuery(capturedLedgerWhere);
      expect(rendered.sql).toContain('`bio_asset_ledger`.`lob_id` = ?');
      expect(rendered.sql).toContain(
        'FROM batch_header bf WHERE bf.farm_id = ?',
      );
      expect(rendered.params).toEqual(
        expect.arrayContaining(['lob-piggery', 'farm-1']),
      );
      expect(mockDbSelect).toHaveBeenCalledTimes(2); // the ledger, and the by-profile breakdown; no GL query for a farm
      expect(res.costingTieOut).toMatchObject({ available: false, rows: [] });
      expect(res.glReconciliation).toMatchObject({
        available: false,
        status: 'UNAVAILABLE',
        reason: 'GL journal lines do not carry a farm dimension.',
        glAccounts: [],
        totalGlBalance: null,
        variance: null,
        isReconciled: false,
      });
    });

    it('bounds both ledger and GL to the active LOB for an operational admin without a farm', async () => {
      let capturedLedgerWhere: any;
      let capturedGlWhere: any;
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn((condition) => {
            capturedLedgerWhere = condition;
            return { orderBy: jest.fn().mockResolvedValue([]) };
          }),
        }),
      });
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn((condition) => {
                capturedGlWhere = condition;
                return { groupBy: jest.fn().mockResolvedValue([]) };
              }),
            }),
          }),
        }),
      });

      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(itemAcquisitionRows),
        }),
      }); // the costed items' own acquisition accounts
      mockDbSelect.mockReturnValueOnce(breakdownRows());
      const scopedService = await serviceWithScope({
        farmId: null,
        restricted: true,
        companyId: 'comp-1',
        lobId: 'lob-piggery',
      });

      const res = await scopedService.getBiologicalAssetRollForward(
        'tenant-1',
        'comp-1',
        '2026-01-01',
        '2026-12-31',
      );

      const dialect = new MySqlDialect();
      const renderedLedger = dialect.sqlToQuery(capturedLedgerWhere);
      const renderedGl = dialect.sqlToQuery(capturedGlWhere);
      expect(renderedLedger.sql).toContain('`bio_asset_ledger`.`lob_id` = ?');
      expect(renderedLedger.params).toContain('lob-piggery');
      expect(renderedGl.sql).toContain('`journal_line`.`lob_id` = ?');
      expect(renderedGl.params).toContain('lob-piggery');
      expect(res.glReconciliation).toMatchObject({
        available: true,
        status: 'AVAILABLE',
        totalGlBalance: 0,
        variance: 0,
        isReconciled: true,
      });
    });

    describe('by costing profile, and the tie-out of the run journals to the GL (Phase 6)', () => {
      const run = (o: Record<string, unknown> = {}) => ({
        ...bioCodesOfEvent('AMORTIZATION'),
        posting_date: '2026-09-30',
        amount: '-82.1447',
        run_id: 'r1',
        animal_id: 'a1',
        item_method: 'AMORTIZATION',
        item_code: 'GP-Imp-F',
        expense_gl: 'gl-exp',
        accum_gl: 'gl-acc',
        fv_gl: null,
        died: 0,
        ...o,
      });
      const line = (o: Record<string, unknown>) => ({
        account_id: 'gl-exp',
        code: '5100',
        name: 'Amortization Expense',
        source: 'BIO_COSTING_RUN',
        posting_date: '2026-09-30',
        debit: '0',
        credit: '0',
        ...o,
      });
      // an account with no journal line in the window has its name looked up on its own
      const nameLookup = () => ({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            limit: jest
              .fn()
              .mockResolvedValue([
                { code: '5100', name: 'Amortization Expense' },
              ]),
          }),
        }),
      });
      const call = async (breakdown: unknown[], gl: unknown[], lookups = 0) => {
        mockDbSelect.mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            where: jest
              .fn()
              .mockReturnValue({ orderBy: jest.fn().mockResolvedValue([]) }),
          }),
        });
        mockDbSelect.mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              innerJoin: jest.fn().mockReturnValue({
                where: jest.fn().mockReturnValue({
                  groupBy: jest.fn().mockResolvedValue([]),
                }),
              }),
            }),
          }),
        });
        mockDbSelect.mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            where: jest.fn().mockResolvedValue(itemAcquisitionRows),
          }),
        }); // the costed items' own acquisition accounts
        mockDbSelect.mockReturnValueOnce(breakdownRows(breakdown));
        mockDbSelect.mockReturnValueOnce(runJournalLines(gl));
        for (let i = 0; i < lookups; i++)
          mockDbSelect.mockReturnValueOnce(nameLookup());
        return service.getBiologicalAssetRollForward(
          'tenant-1',
          'comp-1',
          '2026-09-01',
          '2026-09-30',
        );
      };

      it('splits the roll-forward by profile, with its amortisation, and ties the run journals to the GL: expense, and accumulated amortisation', async () => {
        const res: any = await call(
          [
            run({
              ...bioCodesOfEvent('ACQUISITION'),
              posting_date: '2024-02-07',
              amount: '392.8',
              run_id: null,
            }),
            run({}),
          ],
          [
            line({ debit: '82.1447' }),
            line({
              account_id: 'gl-acc',
              code: '2150',
              name: 'Accumulated amortisation',
              credit: '82.1447',
            }),
          ],
        );
        expect(res.byProfile).toEqual([
          expect.objectContaining({
            key: 'P:GP-Imp-F',
            opening: 392.8,
            amortisation: -82.1447,
            closing: 310.6553,
          }),
        ]);
        const by = (role: string) =>
          res.costingTieOut.rows.find((r: any) => r.role === role);
        expect(by('AMORTISATION_EXPENSE')).toMatchObject({
          account_code: '5100',
          basis: 'PERIOD',
          ledger: 82.1447,
          gl: 82.1447,
          reconciled: true,
        });
        expect(by('ACCUMULATED_AMORTISATION')).toMatchObject({
          account_code: '2150',
          basis: 'TO_DATE',
          ledger: 82.1447,
          gl: 82.1447,
          reconciled: true,
        });
      });

      it('leaves out of every item an animal that no item costs (and batch-level cost): no item code, no accounts to tie to', async () => {
        const res: any = await call(
          [
            run({
              ...bioCodesOfEvent('ACQUISITION'),
              posting_date: '2024-02-07',
              amount: '100',
              run_id: null,
              item_method: null,
              item_code: null,
              expense_gl: 'x',
              accum_gl: 'y',
            }),
            run({}),
          ],
          [
            line({ debit: '82.1447' }),
            line({
              account_id: 'gl-acc',
              code: '2150',
              name: 'Accumulated amortisation',
              credit: '82.1447',
            }),
          ],
        );
        expect(res.byProfile.map((r: any) => r.key)).toEqual(
          expect.arrayContaining(['P:GP-Imp-F']),
        );
        expect(res.byProfile.some((r: any) => r.key === 'P:null')).toBe(false);
      });

      it("shows a difference when a death's amortisation was never cleared: the ledger expects nothing, the GL still holds it", async () => {
        const res: any = await call(
          [run({ died: 1 })],
          [
            line({
              account_id: 'gl-acc',
              code: '2150',
              name: 'Accumulated amortisation',
              credit: '82.1447',
            }),
          ],
          1,
        );
        expect(
          res.costingTieOut.rows.find(
            (r: any) => r.role === 'ACCUMULATED_AMORTISATION',
          ),
        ).toMatchObject({
          ledger: 0,
          gl: 82.1447,
          difference: 82.1447,
          reconciled: false,
        });
      });

      it('shows a posting from elsewhere that landed in the accumulated account (a goods receipt debited to it, JE-000154)', async () => {
        const res: any = await call(
          [run()],
          [
            line({ debit: '82.1447' }),
            line({
              account_id: 'gl-acc',
              code: '2150',
              name: 'Accumulated amortisation',
              credit: '82.1447',
            }),
            line({
              account_id: 'gl-acc',
              code: '2150',
              name: 'Accumulated amortisation',
              source: 'GOODS_RECEIPT',
              posting_date: '2026-01-01',
              debit: '1800',
            }),
          ],
          1,
        );
        expect(
          res.costingTieOut.rows.find(
            (r: any) => r.role === 'ACCUMULATED_AMORTISATION',
          ),
        ).toMatchObject({ ledger: 82.1447, reconciled: false });
        expect(
          res.costingTieOut.rows.find(
            (r: any) => r.role === 'AMORTISATION_EXPENSE',
          ),
        ).toMatchObject({ reconciled: true });
      });

      it('clears: a death with its exit journal leaves nothing in the account on either side', async () => {
        const res: any = await call(
          [run({ died: 1 })],
          [
            line({
              account_id: 'gl-acc',
              code: '2150',
              name: 'Accumulated amortisation',
              credit: '82.1447',
            }),
            line({
              account_id: 'gl-acc',
              code: '2150',
              name: 'Accumulated amortisation',
              source: 'BIO_ASSET_EXIT',
              posting_date: '2026-10-05',
              debit: '82.1447',
            }),
          ],
          1,
        );
        expect(
          res.costingTieOut.rows.find(
            (r: any) => r.role === 'ACCUMULATED_AMORTISATION',
          ),
        ).toMatchObject({ ledger: 0, gl: 0, reconciled: true });
      });
    });
  });

  describe('getPiggeryHerdAnalytics', () => {
    it('aggregates headcount, parity curve, productivity, and disposals', async () => {
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          leftJoin: jest.fn().mockReturnValue({
            leftJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockResolvedValue([
                {
                  animal: {
                    animal_id: 'a-1',
                    is_active: true,
                    gender: 'F',
                    animal_type: 'GILT',
                    parity_count: 0,
                    total_opening_asset_value: '3000.0000',
                    book_value: '3000.0000',
                    current_stage_id: 'st-gilt',
                    breed_id: 'br-york',
                    total_piglets_born_live: 0,
                    total_piglets_weaned: 0,
                  },
                  breed: { breed_name: 'Large White Yorkshire' },
                  stage: { stage_name: 'Gilt Grower' },
                },
                {
                  animal: {
                    animal_id: 'a-2',
                    is_active: true,
                    gender: 'F',
                    animal_type: 'SOW',
                    parity_count: 3,
                    total_opening_asset_value: '4000.0000',
                    book_value: '2800.0000',
                    current_stage_id: 'st-sow',
                    breed_id: 'br-land',
                    total_piglets_born_live: 36,
                    total_piglets_weaned: 32,
                  },
                  breed: { breed_name: 'Landrace' },
                  stage: { stage_name: 'Productive Sow' },
                },
                {
                  animal: {
                    animal_id: 'a-3',
                    is_active: true,
                    gender: 'M',
                    animal_type: 'BOAR',
                    parity_count: 0,
                    total_opening_asset_value: '5000.0000',
                    book_value: '4200.0000',
                    current_stage_id: 'st-boar',
                    breed_id: 'br-duroc',
                    total_piglets_born_live: 0,
                    total_piglets_weaned: 0,
                  },
                  breed: { breed_name: 'Duroc' },
                  stage: { stage_name: 'Boar Active' },
                },
                {
                  animal: {
                    animal_id: 'a-4',
                    is_active: false,
                    gender: 'F',
                    animal_type: 'SOW',
                    parity_count: 6,
                    disposal_type: 'CULLED',
                    gain_loss_on_disposal: '150.0000',
                    total_piglets_born_live: 70,
                    total_piglets_weaned: 65,
                  },
                  breed: { breed_name: 'Landrace' },
                  stage: { stage_name: 'Culled' },
                },
              ]),
            }),
          }),
        }),
      });

      const res = await service.getPiggeryHerdAnalytics('tenant-1', 'comp-1');

      expect(res.totalHeadcount).toBe(3);
      expect(res.totalBookValue).toBe(10000); // 3000 + 2800 + 4200
      expect(res.genderBreakdown.Female).toBe(2);
      expect(res.genderBreakdown.Male).toBe(1);
      expect(res.parityDistribution['Parity 0 (Gilt)']).toBe(1);
      expect(res.parityDistribution['Parity 3']).toBe(1);
      expect(res.productivity.totalPigletsBornLive).toBe(106); // 36 + 70
      expect(res.productivity.totalPigletsWeaned).toBe(97); // 32 + 65
      expect(res.disposals.totalDisposed).toBe(1);
    });
  });

  describe('getBatchCostVarianceReport', () => {
    it('pivots per-type variance rows into a per-batch summary', async () => {
      const batch = {
        batch_id: 'batch-1',
        batch_no: 'PIG-B-2026-01',
        costing_method: 'BIO_ASSET',
        // The cost columns come from the batch's own accumulated cost, not from
        // summing std_value/actual_value — those hold a rate on a PRICE row and
        // a quantity on a USAGE row, so adding them across types is meaningless.
        total_cost: '52000.0000',
      };

      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              orderBy: jest.fn().mockResolvedValue([
                {
                  variance: {
                    variance_id: 'var-1',
                    batch_id: 'batch-1',
                    variance_type: 'PRICE',
                    std_value: '25000.0000',
                    actual_value: '26200.0000',
                    variance_amount: '1200.0000',
                    is_favorable: false,
                    created_at: '2026-06-30 10:00:00',
                  },
                  batch,
                },
                {
                  variance: {
                    variance_id: 'var-2',
                    batch_id: 'batch-1',
                    variance_type: 'USAGE',
                    std_value: '25000.0000',
                    actual_value: '25800.0000',
                    variance_amount: '800.0000',
                    is_favorable: false,
                    created_at: '2026-06-30 10:00:01',
                  },
                  batch,
                },
              ]),
            }),
          }),
        }),
      });

      const res = await service.getBatchCostVarianceReport(
        'tenant-1',
        'comp-1',
      );

      expect(res).toHaveLength(1);
      expect(res[0].batch_no).toBe('PIG-B-2026-01');
      expect(res[0].actual_cost).toBe(52000); // the batch's actual accumulated cost
      expect(res[0].standard_cost).toBe(50000); // actual net of what the variances explain
      expect(res[0].price_variance).toBe(1200);
      expect(res[0].usage_variance).toBe(800);
      expect(res[0].total_variance).toBe(2000);
      expect(res[0].variance_pct).toBe(4);
      expect(res[0].is_favorable).toBe(false);
    });
  });

  /**
   * C3: the reports controller trusted the client-supplied companyId and never
   * applied the farm/animal scope, so a Grasmere standard user's herd-analytics
   * call returned the whole company's herd even though /animal correctly gave
   * them zero rows. These tests pin the two halves of the fix: the query sent
   * to MySQL actually carries the farm predicate, and a caller whose scope
   * already names a company cannot override it via the query string.
   */
  async function serviceWithScope(
    scope: FarmScope,
  ): Promise<FinancialReportsService> {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FinancialReportsService,
        {
          provide: ClsService,
          useValue: {
            get: jest.fn((key: string) =>
              key === FARM_SCOPE_KEY ? scope : mockDb,
            ),
          },
        },
      ],
    }).compile();
    return module.get<FinancialReportsService>(FinancialReportsService);
  }

  describe('getPiggeryHerdAnalytics — farm scope (C3)', () => {
    it('renders the farm predicate in the animal_register query for a farm-restricted caller', async () => {
      let capturedWhere: any;
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          leftJoin: jest.fn().mockReturnValue({
            leftJoin: jest.fn().mockReturnValue({
              where: jest.fn((cond) => {
                capturedWhere = cond;
                return Promise.resolve([]);
              }),
            }),
          }),
        }),
      });

      const scopedService = await serviceWithScope({
        farmId: 'farm-grasmere',
        restricted: true,
        companyId: 'comp-1',
        lobId: 'lob-piggery',
      });

      await scopedService.getPiggeryHerdAnalytics('tenant-1', 'comp-1');

      expect(capturedWhere).toBeDefined();
      const { sql: renderedSql, params } = new MySqlDialect().sqlToQuery(
        capturedWhere,
      );
      // Fails if animalScopeConditions is dropped from the query: without it
      // the where-clause never references location_master or the farm id,
      // and this predicate — the actual leak in C3 — would be gone again.
      expect(renderedSql.toLowerCase()).toContain('location_master');
      expect(renderedSql.toLowerCase()).toMatch(/ and | or /);
      expect(params).toContain('farm-grasmere');
    });
  });

  describe('report company resolution (C3)', () => {
    it("rejects a query companyId that does not match the caller's scoped company with 403", async () => {
      const scopedService = await serviceWithScope({
        farmId: null,
        restricted: false,
        companyId: 'comp-1',
        lobId: null,
      });

      await expect(
        scopedService.getTrialBalance('tenant-1', 'comp-OTHER', '2026-08-06'),
      ).rejects.toThrow('Report company must match the workspace.');
    });

    it('trusts the query companyId only when the caller has no company in scope (tenant/system admin)', async () => {
      mockDbSelect.mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                groupBy: jest.fn().mockResolvedValue([]),
              }),
            }),
          }),
        }),
      });

      const scopedService = await serviceWithScope({
        farmId: null,
        restricted: false,
        companyId: null,
        lobId: null,
      });

      const res = await scopedService.getTrialBalance(
        'tenant-1',
        'comp-any',
        '2026-08-06',
      );
      expect(res.asOfDate).toBe('2026-08-06');
    });
  });
});
