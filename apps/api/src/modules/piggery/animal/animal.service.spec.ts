import { Test, TestingModule } from '@nestjs/testing';
import { AnimalService, resolveAgeAtEntryWeeks } from './animal.service';
import { BatchService } from '../../production/batch/batch.service';
import { AnimalBookValueService } from '../../inventory/bio-asset-ledger/animal-book-value.service';
import { BioCostingStartService } from '../../finance/bio-costing/bio-costing-start.service';
import { BioCostingResidualService } from '../../finance/bio-costing/bio-costing-residual.service';
import { BioCostingExitService } from '../../finance/bio-costing/bio-costing-exit.service';
import { GlPostingService } from '../../finance/journal/gl-posting.service';
import { ClsService } from 'nestjs-cls';
import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { NumberSeriesService } from '../../system/number-series/number-series.service';
import { NobLobResolutionService } from '../../core/operational-area/nob-lob-resolution.service';
import { AnimalMovementLogService } from '../animal-movement-log/animal-movement-log.service';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import {
  transactionCls,
  useFarmScope,
} from '../../../test-utils/transaction-cls';

describe('AnimalService', () => {
  const exitService = { clearOnExit: jest.fn() };
  const glPosting = {
    hasMapping: jest.fn(),
    postBatchCostEntry: jest.fn(),
    animalAssetAccountId: jest.fn().mockResolvedValue(undefined),
    assetAccountForItem: jest.fn().mockResolvedValue(undefined),
  };
  let service: AnimalService;
  let module: TestingModule;
  let batchService: {
    addTransaction: jest.Mock;
    recordAnimalEntry: jest.Mock;
    recordAnimalExit: jest.Mock;
    postAnimalDisposalJournal: jest.Mock;
  };
  let numberSeriesService: NumberSeriesService;
  let cls: ReturnType<typeof transactionCls>;

  const mockDbSelect = jest.fn();
  const mockDbInsert = jest.fn();
  const mockDbUpdate = jest.fn();
  const mockDbTransaction = jest.fn();

  const mockDb = {
    select: mockDbSelect,
    insert: mockDbInsert,
    update: mockDbUpdate,
    transaction: mockDbTransaction,
  };

  const found = (row: any) => ({
    from: jest.fn().mockReturnValue({
      where: jest.fn().mockReturnValue({
        limit: jest.fn().mockResolvedValue(row ? [row] : []),
        for: jest.fn().mockResolvedValue(row ? [row] : []),
      }),
      // findOne joins the animal's source GRN and reads { animal, source_grn_* } (22 Oct).
      leftJoin: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnValue({
          limit: jest.fn().mockResolvedValue(
            row
              ? [
                  {
                    animal: row,
                    source_grn_id: null,
                    source_grn_no: null,
                    source_grn_date: null,
                  },
                ]
              : [],
          ),
        }),
      }),
    }),
  });
  // A read of any shape that resolves to `rows` (14 Oct): an animal registered from a GRN reads the GRN (locked), its
  // lines of the animal's item and how many animals are already registered from it.
  const rowsOf = (rows: any[]) => {
    const chain: any = {};
    for (const k of [
      'from',
      'innerJoin',
      'leftJoin',
      'where',
      'orderBy',
      'limit',
      'for',
      'groupBy',
    ])
      chain[k] = jest.fn(() => chain);
    chain.then = (resolve: any, reject: any) =>
      Promise.resolve(rows).then(resolve, reject);
    return chain;
  };
  const grnReceipt = (over: any = {}) =>
    rowsOf([
      {
        receipt_id: 'grn-1',
        receipt_no: 'GR-000001',
        status: 'POSTED',
        batch_id: 'batch-1',
        ...over,
      },
    ]);
  // The GRN's Bio Asset Ledger entries of the animal's item, one per GRN line (14 Oct): each keeps what remains.
  const grnEntries = (
    ...entries: Array<{ rate: string | null; remaining: string }>
  ) =>
    rowsOf(
      entries.map((e, i) => ({
        entry_id: `bio-grn-${i + 1}`,
        uom: 'HEAD',
        ...e,
      })),
    );
  // Taking an animal from a GRN entry is one update of its remaining.
  const takeFromGrn = () => {
    const where = jest.fn().mockResolvedValue({});
    const set = jest.fn().mockReturnValue({ where });
    mockDbUpdate.mockReturnValue({ set });
    return set;
  };
  const joinedTreatmentRows = (rows: any[]) => ({
    from: () => ({
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockResolvedValue(rows),
    }),
  });

  const baseDto = {
    company_id: 'comp-1',
    nob_id: 'nob-1',
    lob_id: 'lob-1',
    animal_type: 'GILT',
    breed_id: 'breed-1',
    gender: 'F',
    entry_type: 'TRANSFERRED_IN',
    entry_date: '2026-01-01',
    item_id: 'item-1',
    acquisition_cost: 2857.57,
  };

  const nobLobResolution = {
    resolve: jest.fn(
      async (_tenantId: string, _companyId: any, explicit: any) => ({
        nob_id: explicit?.nob_id ?? null,
        lob_id: explicit?.lob_id ?? null,
      }),
    ),
  };

  beforeEach(async () => {
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
    mockDbUpdate.mockReset();
    mockDbTransaction.mockReset();
    mockDbTransaction.mockImplementation(async (work) => work(mockDb));
    nobLobResolution.resolve.mockReset();
    nobLobResolution.resolve.mockImplementation(
      async (_tenantId: string, _companyId: any, explicit: any) => ({
        nob_id: explicit?.nob_id ?? null,
        lob_id: explicit?.lob_id ?? null,
      }),
    );

    cls = transactionCls(mockDb);
    module = await Test.createTestingModule({
      providers: [
        AnimalService,
        { provide: ClsService, useValue: cls },
        {
          provide: AnimalBookValueService,
          useValue: {
            valueOf: jest.fn().mockResolvedValue({
              acquisition: 0,
              capitalised: 0,
              amortised: 0,
              fairValue: 0,
              exits: 0,
              bookValue: 0,
              hasRows: false,
            }),
            valuesFor: jest.fn().mockResolvedValue(new Map()),
            refreshCache: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: BioCostingStartService,
          useValue: {
            assignAnimal: jest.fn().mockResolvedValue({
              assigned: false,
              reason: 'NO_MATCHING_PROFILE',
            }),
            // A new birth date asks what moves her costing start; nothing costs this animal, so nothing moves.
            startForNewBirthDate: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: BioCostingResidualService,
          useValue: {
            forAnimal: jest.fn().mockResolvedValue({
              residual: 0,
              source: 'ITEM',
              latest_amortisation: null,
              latest_amortisation_date: null,
            }),
          },
        },
        { provide: BioCostingExitService, useValue: exitService },
        { provide: GlPostingService, useValue: glPosting },
        {
          provide: AuditLogService,
          useValue: { log: jest.fn().mockResolvedValue({}) },
        },
        {
          provide: NumberSeriesService,
          useValue: {
            generateNext: jest.fn().mockResolvedValue('PIG-2026-0001'),
          },
        },
        { provide: NobLobResolutionService, useValue: nobLobResolution },
        // Checklist 6: transitionStage records a STAGE_CHANGE row.
        {
          provide: AnimalMovementLogService,
          useValue: {
            record: jest.fn().mockResolvedValue(undefined),
            stageEnteredOn: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: BatchService,
          useValue: {
            addTransaction: jest.fn().mockResolvedValue({}),
            syncSchedulerCounts: jest.fn().mockResolvedValue(undefined),
            alignSchedulerToStageEntry: jest.fn().mockResolvedValue(null),
            openSchedulerForAnimalStage: jest.fn().mockResolvedValue(undefined),
            recordAnimalExit: jest
              .fn()
              .mockResolvedValue({ valueRelieved: null, batch: null }),
            recordAnimalEntry: jest.fn().mockResolvedValue(null),
            postAnimalDisposalJournal: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    service = module.get<AnimalService>(AnimalService);
    batchService = module.get(BatchService);
    numberSeriesService = module.get<NumberSeriesService>(NumberSeriesService);
  });

  describe('create', () => {
    it('rejects a PURCHASED_IMPORTED entry missing source_receipt_id', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }));

      await expect(
        service.create(
          { ...baseDto, entry_type: 'PURCHASED_IMPORTED' } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a PURCHASED_LOCAL entry missing acquisition_cost when source_receipt_id is omitted', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }));

      await expect(
        service.create(
          {
            ...baseDto,
            entry_type: 'PURCHASED_LOCAL',
            acquisition_cost: undefined,
          } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows a PURCHASED_LOCAL entry without source_receipt_id when acquisition_cost is provided', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValue(
          found({ animal_id: 'a-1', animal_code: 'PIG-2026-0001' }),
        );
      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(
        {
          ...baseDto,
          entry_type: 'PURCHASED_LOCAL',
          acquisition_cost: 350.5,
        } as any,
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(inserted[0].acquisition_cost).toBe('350.5');
      expect(inserted[0].source_receipt_id).toBeNull();
    });

    it('rejects a BORN_ON_FARM entry missing source_batch_id', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }));

      await expect(
        service.create(
          { ...baseDto, entry_type: 'BORN_ON_FARM' } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    /**
     * D42 and Rishi's addendum: the parents' serial numbers are kept for EVERY
     * animal, whatever its entry type and whether or not the parent is
     * registered here. A purchased animal and a born-on-farm one both carry
     * them, and neither needs a picked parent to do so.
     */
    it.each([
      ['PURCHASED_IMPORTED', { source_receipt_id: 'grn-1' }],
      ['BORN_ON_FARM', { source_batch_id: 'batch-1' }],
    ])(
      'keeps a typed sire and dam serial on a %s animal, with no parent picked',
      async (entryType, extra) => {
        mockDbSelect
          .mockReturnValueOnce(found({ company_id: 'comp-1' }))
          .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
          .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
          .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
          .mockReturnValueOnce(found({ item_id: 'item-1' }))
          // the purchased path reads the receipt, its lines and the animals already registered from it;
          // the born-on-farm path reads the source batch (the receipt row answers it too).
          .mockReturnValueOnce(grnReceipt())
          .mockReturnValueOnce(grnEntries({ rate: '2857.57', remaining: '6' }));
        takeFromGrn();
        mockDbSelect
          .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
          .mockReturnValue(
            found({ animal_id: 'a-1', animal_code: 'PIG-2026-0001' }),
          );
        const inserted: any[] = [];
        mockDbInsert.mockReturnValue({
          values: jest.fn().mockImplementation((v) => {
            inserted.push(v);
            return Promise.resolve({});
          }),
        });

        await service.create(
          {
            ...baseDto,
            entry_type: entryType,
            ...extra,
            sire_serial_no: '  SIRE-PAPER-77  ',
            dam_serial_no: 'DAM-PAPER-88',
          } as any,
          'tenant-123',
          { userId: 'user-1' },
        );

        expect(inserted[0].sire_serial_no).toBe('SIRE-PAPER-77'); // trimmed
        expect(inserted[0].dam_serial_no).toBe('DAM-PAPER-88');
        expect(inserted[0].sire_animal_id).toBeNull();
        expect(inserted[0].dam_animal_id).toBeNull();
      },
    );

    it('fills the sire and dam serial from the registered parents, overriding anything typed', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(
          found({
            animal_id: 'sire-1',
            rfid_tag: 'RFID-SIRE-9',
            animal_code: 'PIG-2026-0100',
          }),
        )
        .mockReturnValueOnce(
          found({
            animal_id: 'dam-1',
            rfid_tag: null,
            animal_code: 'PIG-2026-0200',
          }),
        )
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValue(
          found({ animal_id: 'a-1', animal_code: 'PIG-2026-0001' }),
        );
      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(
        {
          ...baseDto,
          sire_animal_id: '11111111-1111-4111-8111-111111111111',
          dam_animal_id: '22222222-2222-4222-8222-222222222222',
          sire_serial_no: 'typed-by-hand',
        } as any,
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(inserted[0].sire_serial_no).toBe('RFID-SIRE-9');
      expect(inserted[0].dam_serial_no).toBe('PIG-2026-0200'); // no RFID: falls back to the animal code
    });

    it('stores nothing rather than an empty string when the boxes are left blank', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValue(
          found({ animal_id: 'a-1', animal_code: 'PIG-2026-0001' }),
        );
      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(
        { ...baseDto, sire_serial_no: '   ', dam_serial_no: '' } as any,
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(inserted[0].sire_serial_no).toBeNull();
      expect(inserted[0].dam_serial_no).toBeNull();
    });

    it('computes total_opening_asset_value and generates animal_code via NumberSeriesService', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' })) // generateAnimalCode resolves the series prefix from the LOB
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            animal_code: 'PIG-2026-0001',
            total_opening_asset_value: '2857.57',
          }),
        ); // findOne

      const insertedRecords: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          insertedRecords.push(v);
          return Promise.resolve({});
        }),
      });

      const result = await service.create(baseDto as any, 'tenant-123', {
        userId: 'user-1',
      });

      expect(numberSeriesService.generateNext).toHaveBeenCalledWith(
        'ANIMAL_PIGGERY',
        'tenant-123',
        'comp-1',
        undefined,
        expect.any(Object),
      );
      const animalInsert = insertedRecords[0];
      expect(animalInsert.total_opening_asset_value).toBe('2857.57');
      expect(animalInsert.animal_code).toBe('PIG-2026-0001');
      expect(result.animal_code).toBe('PIG-2026-0001');
      const ledgerInsert = insertedRecords[1];
      expect(ledgerInsert).toMatchObject({
        entry_type: 'TRANSFER',
        transaction_type: 'TRANSFER_RECEIPT',
        document_type: 'ANIMAL_REGISTRATION',
      });
      expect(ledgerInsert.cost_amount).toBe('2857.57');
    });

    it('joins the ACTIVE batch it is registered into, and ledgers its acquisition against that batch', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValueOnce(
          found({ animal_id: 'a-1', animal_code: 'PIG-2026-0001' }),
        );
      const insertedRecords: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          insertedRecords.push(v);
          return Promise.resolve({});
        }),
      });
      batchService.recordAnimalEntry.mockResolvedValueOnce({
        batch_id: 'b-171',
        batch_no: 'BATCH-000171',
      });

      await service.create(baseDto as any, 'tenant-123', { userId: 'user-1' });

      expect(batchService.recordAnimalEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          animal_id: insertedRecords[0].animal_id,
          book_value: '2857.57',
        }),
        baseDto.entry_date,
        'tenant-123',
        { userId: 'user-1' },
      );
      expect(insertedRecords[1]).toMatchObject({
        entry_type: 'TRANSFER',
        batch_id: 'b-171',
        batch_no: 'BATCH-000171',
      });
    });

    it('runs number issuance, Animal insert, and opening ledger insert in one transaction', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }));
      mockDbInsert
        .mockReturnValueOnce({ values: jest.fn().mockResolvedValue({}) })
        .mockReturnValueOnce({
          values: jest.fn().mockRejectedValue(new Error('ledger unavailable')),
        });

      await expect(
        service.create(baseDto as any, 'tenant-123'),
      ).rejects.toThrow('ledger unavailable');
      expect(mockDbTransaction).toHaveBeenCalledTimes(1);
    });

    it('rejects a duplicate rfid_tag within the tenant', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(
          found({ animal_id: 'existing-animal', animal_code: 'PIG-2026-0007' }),
        );

      await expect(
        service.create(
          { ...baseDto, rfid_tag: ' rfid-001 ' } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(
        "RFID tag 'RFID-001' is already assigned to animal PIG-2026-0007.",
      );
      expect(mockDbInsert).not.toHaveBeenCalled();
    });

    it('refuses to create an Animal row in a Count Only Batch', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(
          found({
            batch_id: 'count-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            farm_id: 'farm-1',
            breed_id: 'breed-1',
            animal_tracking: 'COUNT_ONLY',
          }),
        );

      await expect(
        service.create(
          {
            ...baseDto,
            current_batch_id: 'count-1',
            current_stage_id: 'stage-1',
          } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(/Count Only/i);
      expect(mockDbInsert).not.toHaveBeenCalled();
      expect(numberSeriesService.generateNext).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('rejects sire_animal_id equal to the animal itself', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({ animal_id: 'a-1', company_id: 'comp-1' }),
      );

      await expect(
        service.update('a-1', { sire_animal_id: 'a-1' }, 'tenant-123'),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects dam_animal_id equal to the animal itself', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({ animal_id: 'a-1', company_id: 'comp-1' }),
      );

      await expect(
        service.update('a-1', { dam_animal_id: 'a-1' }, 'tenant-123'),
      ).rejects.toThrow(BadRequestException);
    });

    it.each([
      ['batch', { current_batch_id: 'batch-other' }],
      ['location', { current_location_id: 'pen-other' }],
      ['stage', { current_stage_id: 'stage-other' }],
    ])(
      'does not let the ordinary edit path change the animal %s',
      async (_field, change) => {
        mockDbSelect.mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            current_batch_id: 'batch-1',
            current_location_id: 'pen-1',
            current_stage_id: 'stage-1',
          }),
        );

        await expect(
          service.update('a-1', change as any, 'tenant-123'),
        ).rejects.toThrow(/transfer|stage transition/i);
        expect(mockDbUpdate).not.toHaveBeenCalled();
      },
    );

    it('does not let the ordinary edit path clear placement', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({
          animal_id: 'a-1',
          company_id: 'comp-1',
          current_batch_id: 'batch-1',
          current_location_id: 'pen-1',
          current_stage_id: 'stage-1',
        }),
      );

      await expect(
        service.update('a-1', { current_batch_id: null } as any, 'tenant-123'),
      ).rejects.toThrow(/transfer/i);
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });
  });

  // Bio-asset costing Phase 2: the card shows what the animal's own bio-asset ledger says, not the register's cache.
  describe('findOne — book value from the ledger', () => {
    const row = {
      animal_id: 'a-1',
      book_value: '300.0000',
      total_amortised: '0.0000',
      current_bio_asset_value: '300.0000',
    };

    it('overlays the ledger-derived book value, accumulated amortisation and current value on the cached columns', async () => {
      mockDbSelect.mockReturnValueOnce(found(row));
      (module.get(AnimalBookValueService) as any).valueOf = jest
        .fn()
        .mockResolvedValue({
          acquisition: 300,
          capitalised: 97.5,
          amortised: 20,
          fairValue: 0,
          exits: 0,
          bookValue: 377.5,
          hasRows: true,
        });
      const animal = await service.findOne('a-1');
      expect(animal).toMatchObject({
        book_value: '377.5000',
        total_amortised: '20.0000',
        current_bio_asset_value: '377.5000',
      });
    });

    it('keeps the column for an animal the ledger has never seen, rather than showing nil', async () => {
      mockDbSelect.mockReturnValueOnce(found(row));
      const animal = await service.findOne('a-1');
      expect(animal.book_value).toBe('300.0000');
    });
  });

  describe('where an animal came from, by name', () => {
    const rowOf = (over: object) => ({
      animal_id: 'a-1',
      book_value: '300.0000',
      total_amortised: '0.0000',
      current_bio_asset_value: '300.0000',
      ...over,
    });

    it('names the goods receipt an animal arrived on, not its id', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found(
            rowOf({
              source_receipt_id: '6e453f5e-2449-4ba2-a5ce-064faa721c28',
            }),
          ),
        )
        .mockReturnValueOnce(found({ receipt_no: 'GR-000007' }));
      const animal = await service.findOne('a-1');
      expect(animal).toMatchObject({
        source_receipt_no: 'GR-000007',
        source_batch_no: null,
        source_batch_label: null,
      });
    });

    it('names the source batch by its number', async () => {
      mockDbSelect
        .mockReturnValueOnce(found(rowOf({ source_batch_id: 'b-1' })))
        .mockReturnValueOnce(
          found({ batch_no: 'BATCH-000007', is_litter_lot: false }),
        );
      const animal = await service.findOne('a-1');
      expect(animal).toMatchObject({
        source_receipt_no: null,
        source_batch_no: 'BATCH-000007',
        source_batch_label: 'BATCH-000007',
      });
    });

    it('names a litter by its sow and the day she farrowed, since a litter is not a batch to anyone reading the card', async () => {
      mockDbSelect
        .mockReturnValueOnce(found(rowOf({ source_batch_id: 'lot-1' })))
        .mockReturnValueOnce(
          found({ batch_no: 'LIT-000002', is_litter_lot: true }),
        )
        .mockReturnValueOnce(
          rowsOf([
            {
              sow: 'PIG-2025-0002',
              farrowed: '2026-08-07',
              lot_no: 'LOT-00004',
            },
          ]),
        );
      const animal = await service.findOne('a-1');
      expect(animal).toMatchObject({
        source_batch_no: 'LIT-000002',
        source_batch_label:
          'Litter of PIG-2025-0002, farrowed 2026-08-07 (LOT-00004)',
      });
    });

    it('has none for an animal with no source, and looks nothing up', async () => {
      mockDbSelect.mockReturnValueOnce(found(rowOf({})));
      const animal = await service.findOne('a-1');
      expect(animal).toMatchObject({
        source_receipt_no: null,
        source_batch_no: null,
        source_batch_label: null,
      });
      expect(mockDbSelect).toHaveBeenCalledTimes(1);
    });
  });

  // Phase 1 access foundation, Task 6: animals belong to the farm holding
  // their current_location_id (or, absent one, their current_batch_id's
  // farm) — see common/farm-scope.ts. A restricted user or an admin with an
  // active farm must not read, nor place an animal onto, another farm.
  describe('farm scope', () => {
    it('answers 404 for an animal on another farm', async () => {
      useFarmScope(cls, {
        farmId: 'farm-g',
        restricted: true,
        companyId: 'co-1',
        lobId: 'lob-pig',
      });
      // findOne's own select answers empty — as it would once the farm
      // condition excludes a row that exists but sits on another farm.
      mockDbSelect.mockReturnValueOnce(found(null));

      await expect(service.findOne('animal-on-kintyre')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('refuses placing an animal on another farm', async () => {
      useFarmScope(cls, {
        farmId: 'farm-g',
        restricted: true,
        companyId: 'co-1',
        lobId: 'lob-pig',
      });
      // location_type matters since the pen-only placement rule: a non-Pen row
      // is refused before the farm assertion this test exists to exercise.
      const penOnKintyre = {
        location_id: 'pen-k',
        parent: 'shed-k',
        farm_id: 'farm-k',
        location_type: 'PEN',
      };
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found(penOnKintyre)) // current_location_id assertExists
        .mockReturnValueOnce(found(penOnKintyre)); // assertLocationOnActiveFarm -> farmOfLocation

      await expect(
        // In the caller's own company and LOB, so only the location is at fault.
        service.create(
          {
            ...baseDto,
            company_id: 'co-1',
            lob_id: 'lob-pig',
            current_location_id: 'pen-k',
          } as any,
          'tenant-1',
        ),
      ).rejects.toThrow('Animal placement is not on your active farm.');
    });

    it('refuses a location-only placement when the Breed is not available in this operational scope', async () => {
      useFarmScope(cls, {
        farmId: 'farm-g',
        restricted: true,
        companyId: 'co-1',
        lobId: 'lob-pig',
      });
      const penOnGrasmere = {
        location_id: 'pen-g',
        parent_location_id: 'shed-g',
        farm_id: 'farm-g',
        location_type: 'PEN',
        tenant_id: 'tenant-1',
        company_id: 'co-1',
        nob_id: 'nob-1',
        lob_id: 'lob-pig',
        is_active: true,
        deleted_at: null,
      };
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'co-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-pig' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-k' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found(penOnGrasmere))
        .mockReturnValueOnce(
          found({
            ...penOnGrasmere,
            location_id: 'farm-g',
            location_type: 'FARM',
            parent_location_id: null,
          }),
        )
        .mockReturnValueOnce(found(null));

      await expect(
        service.create(
          {
            ...baseDto,
            company_id: 'co-1',
            lob_id: 'lob-pig',
            breed_id: 'breed-k',
            current_location_id: 'pen-g',
          } as any,
          'tenant-1',
        ),
      ).rejects.toThrow(/Breed.*not available.*operational scope/i);
      expect(mockDbInsert).not.toHaveBeenCalled();
      expect(numberSeriesService.generateNext).not.toHaveBeenCalled();
    });
  });

  /**
   * Recovery review C2: create wrote the caller's company_id and lob_id
   * unchecked (the row landed, then the read-back 404'd), and every secondary
   * reference was a tenant-wide existence check — an oracle for other farms.
   */
  describe('create is bounded by the caller scope before anything is written', () => {
    const grasmereOperator = {
      farmId: 'farm-g',
      restricted: true,
      companyId: 'co-1',
      lobId: 'lob-pig',
    };
    const penOnGrasmere = {
      location_id: 'pen-g',
      parent: 'shed-g',
      parent_location_id: 'shed-g',
      farm_id: 'farm-g',
      company_id: 'co-1',
      lob_id: null,
      location_type: 'PEN',
    };
    const recordInserts = () =>
      mockDbInsert.mockReturnValue({ values: jest.fn().mockResolvedValue({}) });

    it("refuses another LOB's lob_id before any insert", async () => {
      useFarmScope(cls, grasmereOperator);
      // The full happy path is mocked, so without the LOB assertion the create
      // would reach the insert (the reviewer's exploit) and this test would fail.
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'co-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-other' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found(penOnGrasmere))
        .mockReturnValueOnce(found(penOnGrasmere))
        .mockReturnValueOnce(found({ lob_code: 'OTHER' }))
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));
      recordInserts();

      await expect(
        service.create(
          {
            ...baseDto,
            company_id: 'co-1',
            lob_id: 'lob-other',
            current_location_id: 'pen-g',
          } as any,
          'tenant-1',
        ),
      ).rejects.toThrow('Not authorized for this line of business.');
      expect(mockDbInsert).not.toHaveBeenCalled();
      expect(numberSeriesService.generateNext).not.toHaveBeenCalled();
    });

    it("refuses a company admin's create in a company other than the selected one, before any insert", async () => {
      useFarmScope(cls, {
        farmId: null,
        restricted: false,
        companyId: 'co-1',
        lobId: null,
      });
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'co-2' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));
      recordInserts();

      await expect(
        service.create({ ...baseDto, company_id: 'co-2' } as any, 'tenant-1'),
      ).rejects.toThrow(ForbiddenException);
      expect(mockDbInsert).not.toHaveBeenCalled();
    });

    it('refuses a restricted user who names neither a location nor a batch', async () => {
      useFarmScope(cls, grasmereOperator);

      await expect(
        service.create(
          { ...baseDto, company_id: 'co-1', lob_id: 'lob-pig' } as any,
          'tenant-1',
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Choose where this animal is: a batch or a location on your farm.',
        ),
      );
      // Before the fix this animal was created on no farm at all.
      expect(mockDbInsert).not.toHaveBeenCalled();
    });

    it('also refuses a company admin who names neither a location nor a batch', async () => {
      useFarmScope(cls, {
        farmId: null,
        restricted: false,
        companyId: 'co-1',
        lobId: null,
      });

      await expect(
        service.create({ ...baseDto, company_id: 'co-1' } as any, 'tenant-1'),
      ).rejects.toThrow('Choose where this animal is');
      expect(mockDbInsert).not.toHaveBeenCalled();
      expect(numberSeriesService.generateNext).not.toHaveBeenCalled();
    });

    it('refuses a restricted user whose batch resolves to no farm', async () => {
      useFarmScope(cls, { ...grasmereOperator, farmId: null });
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'co-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-pig' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(
          found({
            batch_id: 'b-legacy',
            tenant_id: 'tenant-1',
            company_id: 'co-1',
            nob_id: 'nob-1',
            lob_id: 'lob-pig',
            breed_id: 'breed-1',
            animal_tracking: 'REGISTERED',
            farm_id: null,
          }),
        );

      await expect(
        service.create(
          {
            ...baseDto,
            company_id: 'co-1',
            lob_id: 'lob-pig',
            current_batch_id: 'b-legacy',
          } as any,
          'tenant-1',
        ),
      ).rejects.toThrow('Batch has no farm');
      expect(mockDbInsert).not.toHaveBeenCalled();
    });

    // Each reference that exists on another farm must answer exactly as a
    // missing id does, and must be looked up through the caller's scope. The
    // mocked query returns nothing either way, so the discriminating assertion
    // is the rendered WHERE: before the fix it carried no scope at all.
    it.each([
      [
        'source batch',
        { source_batch_id: 'b-k' },
        "Batch with ID 'b-k' not found.",
        '`batch_header`.`farm_id` = ?',
      ],
      [
        'current batch',
        { current_batch_id: 'b-k' },
        "Current Batch with ID 'b-k' not found.",
        '`batch_header`.`company_id` = ?',
      ],
      [
        'sire',
        { sire_animal_id: 'sire-k' },
        "Sire animal with ID 'sire-k' not found.",
        'animal_register af',
      ],
      [
        'dam',
        { dam_animal_id: 'dam-k' },
        "Dam animal with ID 'dam-k' not found.",
        'animal_register af',
      ],
      [
        'source receipt',
        { entry_type: 'PURCHASED_LOCAL', source_receipt_id: 'grn-k' },
        "Goods receipt with ID 'grn-k' not found.",
        'lf.farm_id = ?',
      ],
    ])(
      'answers an out-of-scope %s with the missing-id not-found',
      async (_label, reference, message, scopeSql) => {
        useFarmScope(cls, {
          farmId: 'farm-g',
          restricted: false,
          companyId: 'co-1',
          lobId: null,
        });
        let captured: any;
        mockDbSelect
          .mockReturnValueOnce(found({ company_id: 'co-1' }))
          .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
          .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
          .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
          .mockReturnValueOnce(found({ item_id: 'item-1' }))
          .mockReturnValue({
            from: () => ({
              where: (condition: any) => {
                captured = condition;
                // The source receipt is read FOR UPDATE (14 Oct): limit(1).for('update').
                return {
                  limit: () =>
                    Object.assign(Promise.resolve([]), { for: async () => [] }),
                };
              },
            }),
          });

        await expect(
          service.create(
            {
              ...baseDto,
              company_id: 'co-1',
              current_location_id: 'pen-g',
              ...reference,
            } as any,
            'tenant-1',
          ),
        ).rejects.toThrow(new NotFoundException(message));
        const rendered = new MySqlDialect().sqlToQuery(captured);
        expect(rendered.sql).toContain(scopeSql);
        expect(rendered.params).toContain('co-1');
        expect(mockDbInsert).not.toHaveBeenCalled();
      },
    );
  });

  // BBP §6: "teat count < 15 is a hard block at selection" — regardless of TSI score. There is
  // no dedicated gilt-selection endpoint in this codebase yet, so the guard sits on every path
  // that can carry no_of_teats onto a GILT: create() and update().
  describe('teat count guard', () => {
    it('refuses to update an animal with a teat count below 1', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({ animal_id: 'a-1', company_id: 'comp-1', animal_type: 'GILT' }),
      );

      await expect(
        service.update('a-1', { no_of_teats: 0, tsi: 99.9 }, 'tenant-123'),
      ).rejects.toThrow(/teat/i);
    });

    it('refuses to update an animal with a teat count above 99', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({ animal_id: 'a-1', company_id: 'comp-1', animal_type: 'GILT' }),
      );

      await expect(
        service.update('a-1', { no_of_teats: 100 }, 'tenant-123'),
      ).rejects.toThrow(/teat/i);
    });

    it('allows updating an animal with a teat count in 1..99 range, including below 15', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            animal_type: 'GILT',
          }),
        )
        .mockReturnValueOnce(found({ animal_id: 'a-1', no_of_teats: 12 }));

      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });

      await expect(
        service.update('a-1', { no_of_teats: 12 }, 'tenant-123'),
      ).resolves.toBeDefined();
    });

    it('refuses to create an animal with a teat count outside 1..99', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }));

      await expect(
        service.create(
          { ...baseDto, animal_type: 'GILT', no_of_teats: 0 } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(/teat/i);
    });
  });

  /**
   * TDD tracker Excel row 12 (S.No. 11): "Age at entry week, should be auto
   * computed as per DOB of BORN ON FARM animals and MANUAL ENTRY if animals
   * are IMPORTED." The Animal Register Master Template's column G is the
   * narrower rule Rishi chose on 2026-09-08: computed whenever DOB is known,
   * typed only when it is not.
   */
  /**
   * A purchased animal's cost is a fact on the receipt it arrived on, not a
   * number somebody retypes into the register. Rishi, 2026-09-08.
   */
  describe('acquisition cost from the source receipt', () => {
    const purchased = {
      ...baseDto,
      entry_type: 'PURCHASED_LOCAL',
      source_receipt_id: 'grn-1',
      acquisition_cost: 999,
    };

    it('takes the cost from the receipt line, ignoring what the caller sent', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(grnReceipt())
        .mockReturnValueOnce(grnEntries({ rate: '1500.0000', remaining: '6' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));
      takeFromGrn();

      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(purchased as any, 'tenant-123');

      expect(inserted[0].acquisition_cost).toBe('1500');
    });

    it('refuses when the receipt carries no line for this animal item', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(grnReceipt())
        .mockReturnValueOnce(grnEntries());

      await expect(
        service.create(purchased as any, 'tenant-123'),
      ).rejects.toThrow(/receipt/i);
    });

    it('accepts a purchased entry that sends no cost at all', async () => {
      // The form cannot send it: the field is readOnly for purchased animals,
      // and readOnly fields are stripped from the payload. The receipt is the
      // source, so its absence is correct rather than an error.
      const { acquisition_cost, ...noCost } = purchased;
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(grnReceipt())
        .mockReturnValueOnce(grnEntries({ rate: '1500.0000', remaining: '6' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));
      takeFromGrn();

      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(noCost as any, 'tenant-123');

      expect(inserted[0].acquisition_cost).toBe('1500');
      expect(inserted[0].total_opening_asset_value).toBe('1500');
    });

    it('refuses a non-purchased entry that sends no cost, since nothing can supply it', async () => {
      const { acquisition_cost, ...noCost } = baseDto as any;
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }));

      await expect(service.create(noCost, 'tenant-123')).rejects.toThrow(
        /acquisition cost/i,
      );
    });

    it('leaves a non-purchased entry cost exactly as entered', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));

      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(
        { ...baseDto, acquisition_cost: 2857.57 } as any,
        'tenant-123',
      );

      expect(inserted[0].acquisition_cost).toBe('2857.57');
    });

    // 14 Oct (Rishi): a biological asset is not stock. A GRN is a + entry in the Bio Asset Ledger; each animal
    // registered from it is taken from that entry (its remaining counts down) and is the ledger's +1, at that
    // GRN line's cost. Nothing touches the inventory ledger.
    const registerFrom = (receipt: any, entries: any) =>
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(receipt)
        .mockReturnValueOnce(entries)
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValue(found({ animal_id: 'a-1', animal_code: 'PIG-0001' }));

    it('takes the animal from the GRN entry and writes its +1, naming that entry, with the GRN and its entries locked', async () => {
      const receipt = grnReceipt();
      const entries = grnEntries({ rate: '1500.0000', remaining: '4' });
      registerFrom(receipt, entries);
      const set = takeFromGrn();
      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(purchased as any, 'tenant-123');

      expect(receipt.for).toHaveBeenCalledWith('update');
      expect(entries.for).toHaveBeenCalledWith('update');
      expect(set).toHaveBeenCalledWith({
        remaining_quantity: expect.anything(),
      });
      const bio = inserted.find(
        (v) => v.document_type === 'ANIMAL_REGISTRATION',
      );
      expect(bio).toMatchObject({
        document_type: 'ANIMAL_REGISTRATION',
        source_entry_id: 'bio-grn-1',
        quantity: '1.0000',
        cost_amount: '1500',
        uom: 'HEAD',
      });
    });

    it("takes from the next GRN line's entry, at its cost, once the first line has none left", async () => {
      registerFrom(
        grnReceipt(),
        grnEntries(
          { rate: '1000.0000', remaining: '0' },
          { rate: '1200.0000', remaining: '3' },
        ),
      );
      takeFromGrn();
      const inserted: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          inserted.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(purchased as any, 'tenant-123');

      expect(inserted[0].acquisition_cost).toBe('1200');
      expect(
        inserted.find((v) => v.document_type === 'ANIMAL_REGISTRATION')
          .source_entry_id,
      ).toBe('bio-grn-2');
    });

    it('refuses when every animal the GRN received is already registered', async () => {
      registerFrom(
        grnReceipt(),
        grnEntries({ rate: '1500.0000', remaining: '0' }),
      );
      await expect(
        service.create(purchased as any, 'tenant-123'),
      ).rejects.toThrow(/GR-000001 has no animals of this item left/);
      expect(mockDbInsert).not.toHaveBeenCalled();
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it('refuses a GRN that is not posted yet', async () => {
      registerFrom(
        grnReceipt({ status: 'DRAFT' }),
        grnEntries({ rate: '1500.0000', remaining: '6' }),
      );
      await expect(
        service.create(purchased as any, 'tenant-123'),
      ).rejects.toThrow(/GR-000001 is not posted yet/);
    });
  });

  describe('age at entry weeks (TDD row 12)', () => {
    it('computes whole weeks between dob and entry_date', () => {
      expect(
        resolveAgeAtEntryWeeks('2025-12-04', '2026-01-01', undefined),
      ).toBe(4);
    });

    it('floors a partial week rather than rounding it up', () => {
      // 27 days is three weeks and six days. The animal has not lived a fourth week.
      expect(
        resolveAgeAtEntryWeeks('2025-12-05', '2026-01-01', undefined),
      ).toBe(3);
    });

    it('is zero for an animal born on the day it entered the register', () => {
      expect(
        resolveAgeAtEntryWeeks('2026-01-01', '2026-01-01', undefined),
      ).toBe(0);
    });

    it('ignores a client-supplied value when dob is known', () => {
      // Otherwise the stored age and the stored dob can disagree, and the row
      // stops being self-consistent.
      expect(resolveAgeAtEntryWeeks('2025-12-04', '2026-01-01', 99)).toBe(4);
    });

    it('keeps the typed value when dob is unknown', () => {
      expect(resolveAgeAtEntryWeeks(null, '2026-01-01', 12)).toBe(12);
    });

    it('is null when dob is unknown and nothing was typed', () => {
      expect(resolveAgeAtEntryWeeks(null, '2026-01-01', undefined)).toBeNull();
    });

    it('rejects a dob after the entry date', () => {
      expect(() =>
        resolveAgeAtEntryWeeks('2026-02-01', '2026-01-01', undefined),
      ).toThrow(/before/i);
    });

    it('rejects a negative typed age', () => {
      expect(() => resolveAgeAtEntryWeeks(null, '2026-01-01', -1)).toThrow(
        /age at entry/i,
      );
    });

    it('rejects a typed age beyond the typo guard', () => {
      expect(() => resolveAgeAtEntryWeeks(null, '2026-01-01', 521)).toThrow(
        /age at entry/i,
      );
    });

    it('rejects a bad age before the number series issues a code', async () => {
      // A rejected create must not burn a sequence. Driving the real API showed
      // it did: a create refused for age 521 still consumed PIG-2026-0022, and
      // the register jumped 0021 -> 0023 with nothing in between.
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }));

      await expect(
        service.create(
          { ...baseDto, age_at_entry_weeks: 521 } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(/age at entry/i);

      expect(numberSeriesService.generateNext).not.toHaveBeenCalled();
    });

    it('stores the computed age on create when dob is given', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));

      const insertedRecords: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          insertedRecords.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(
        { ...baseDto, dob: '2025-12-04', age_at_entry_weeks: 99 } as any,
        'tenant-123',
      );

      expect(insertedRecords[0].age_at_entry_weeks).toBe(4);
    });

    it('stores the typed age on create when dob is omitted', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ company_id: 'comp-1' }))
        .mockReturnValueOnce(found({ nob_id: 'nob-1' }))
        .mockReturnValueOnce(found({ lob_id: 'lob-1' }))
        .mockReturnValueOnce(found({ breed_id: 'breed-1' }))
        .mockReturnValueOnce(found({ item_id: 'item-1' }))
        .mockReturnValueOnce(found({ lob_code: 'PIGGERY' }))
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));

      const insertedRecords: any[] = [];
      mockDbInsert.mockReturnValue({
        values: jest.fn().mockImplementation((v) => {
          insertedRecords.push(v);
          return Promise.resolve({});
        }),
      });

      await service.create(
        { ...baseDto, age_at_entry_weeks: 12 } as any,
        'tenant-123',
      );

      expect(insertedRecords[0].age_at_entry_weeks).toBe(12);
    });

    it('recomputes the age when dob is edited', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            animal_type: 'SOW',
            dob: null,
            entry_date: '2026-01-01',
          }),
        )
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));

      let updated: any;
      mockDbUpdate.mockReturnValue({
        set: jest.fn().mockImplementation((v) => {
          updated = v;
          return { where: jest.fn().mockResolvedValue({}) };
        }),
      });

      await service.update('a-1', { dob: '2025-12-04' } as any, 'tenant-123');

      expect(updated.age_at_entry_weeks).toBe(4);
    });

    it('leaves the age untouched when the update names neither dob nor the age', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            animal_type: 'SOW',
            dob: '2025-12-04',
            entry_date: '2026-01-01',
          }),
        )
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));

      let updated: any;
      mockDbUpdate.mockReturnValue({
        set: jest.fn().mockImplementation((v) => {
          updated = v;
          return { where: jest.fn().mockResolvedValue({}) };
        }),
      });

      await service.update('a-1', { grading: 7 } as any, 'tenant-123');

      expect(updated).not.toHaveProperty('age_at_entry_weeks');
    });

    it('refuses a typed age on update when the animal has a dob', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            animal_type: 'SOW',
            dob: '2025-12-04',
            entry_date: '2026-01-01',
          }),
        )
        .mockReturnValueOnce(found({ animal_id: 'a-1' }));

      let updated: any;
      mockDbUpdate.mockReturnValue({
        set: jest.fn().mockImplementation((v) => {
          updated = v;
          return { where: jest.fn().mockResolvedValue({}) };
        }),
      });

      await service.update(
        'a-1',
        { age_at_entry_weeks: 99 } as any,
        'tenant-123',
      );

      // The dob still governs — the typed value is discarded, not merged.
      expect(updated.age_at_entry_weeks).toBe(4);
    });
  });

  describe('what registering an animal posts to the general ledger', () => {
    const register = (over: object) =>
      (service as any).postAcquisitionJournal(
        {
          animalCode: 'PIG-2026-0009',
          companyId: 'co-1',
          entryType: 'PURCHASED_LOCAL',
          fromReceipt: false,
          amount: 900,
          date: '2026-10-20',
          nobId: 'nob-1',
          lobId: 'lob-1',
          ...over,
        },
        'tenant-1',
        { userId: 'u1' },
      );
    const posted = () =>
      glPosting.postBatchCostEntry.mock.calls.map(
        ([p]: any) =>
          `${p.transactionType}:${p.amount}:${p.sourceDocumentType}:${p.documentNo}`,
      );

    beforeEach(() => {
      glPosting.hasMapping.mockReset().mockResolvedValue(true);
      glPosting.postBatchCostEntry.mockReset().mockResolvedValue({});
    });

    it('an animal bought with no goods receipt is an asset owed for: Dr asset / Cr payables, against her registration', async () => {
      await register({});
      expect(posted()).toEqual([
        'BIO_ACQUISITION:900:ANIMAL_REGISTRATION:PIG-2026-0009',
      ]);
    });

    it('a gilt born on the farm takes her cost out of Piglets Inventory', async () => {
      await register({ entryType: 'BORN_ON_FARM', amount: 7.5073 });
      expect(posted()).toEqual([
        'BIO_GILT_ACQUISITION:7.5073:ANIMAL_REGISTRATION:PIG-2026-0009',
      ]);
    });

    it('an animal that arrived on a goods receipt posts nothing: the receipt did', async () => {
      await register({ fromReceipt: true, entryType: 'PURCHASED_IMPORTED' });
      expect(glPosting.postBatchCostEntry).not.toHaveBeenCalled();
    });

    it('posts nothing for an animal at no cost, a transfer in, or where the mapping is not set up', async () => {
      await register({ amount: 0 });
      await register({ entryType: 'TRANSFERRED_IN' });
      glPosting.hasMapping.mockResolvedValue(false);
      await register({});
      expect(glPosting.postBatchCostEntry).not.toHaveBeenCalled();
    });
  });

  describe('what an exit posts to the general ledger', () => {
    const animal = {
      animal_id: 'a-1',
      animal_code: 'PIG-2025-0002',
      company_id: 'co-1',
      nob_id: 'nob-1',
      lob_id: 'lob-1',
      costing_start_date: '2026-05-25',
    } as any;
    const exit = (dto: object, book: number | null) =>
      (service as any).postExitJournals(
        animal,
        { disposal_date: '2026-10-20', ...dto },
        book,
        'tenant-1',
        { userId: 'u1' },
      );
    const posted = () =>
      glPosting.postBatchCostEntry.mock.calls.map(
        ([p]: any) =>
          `${p.transactionType}:${p.amount}${p.reverseDirection ? ':reversed' : ''}`,
      );

    beforeEach(() => {
      glPosting.hasMapping.mockReset().mockResolvedValue(true);
      glPosting.postBatchCostEntry.mockReset().mockResolvedValue({});
      glPosting.animalAssetAccountId.mockReset().mockResolvedValue(undefined);
      exitService.clearOnExit.mockReset().mockResolvedValue({ cleared: 12 });
    });

    it('a sale above her book value books the proceeds and the gain, after clearing what she was amortised', async () => {
      await exit({ disposal_type: 'SOLD', disposal_value: 1000 }, 900);
      expect(exitService.clearOnExit).toHaveBeenCalledWith(
        'a-1',
        '2026-10-20',
        'tenant-1',
        'u1',
        'sold',
      );
      expect(posted()).toEqual([
        'BIO_SALE_PROCEEDS:1000',
        'BIO_DISPOSAL_SOLD:100',
      ]);
      expect(
        glPosting.postBatchCostEntry.mock.calls.map(
          ([p]: any) => p.sourceDocumentType,
        ),
      ).toEqual(['ANIMAL_EXIT', 'ANIMAL_EXIT']);
    });

    it('a sale below her book value books the loss in the opposite direction', async () => {
      await exit({ disposal_type: 'SOLD', disposal_value: 700 }, 900);
      expect(posted()).toEqual([
        'BIO_SALE_PROCEEDS:700',
        'BIO_DISPOSAL_SOLD:200:reversed',
      ]);
    });

    it('a cull with no proceeds writes her book value off as a loss and books no proceeds', async () => {
      await exit({ disposal_type: 'CULLED' }, 900);
      expect(posted()).toEqual(['BIO_DISPOSAL_SOLD:900:reversed']);
    });

    it('a death with no batch to post it is written off to mortality at her book value (mature once her costing has started)', async () => {
      await exit({ disposal_type: 'DIED' }, 640);
      expect(posted()).toEqual(['BIO_MORTALITY_MATURE:640']);
      // Against her animal code as an animal exit, not as a batch (a batch PIG-2025-0002 does not exist, so the journal's source could not be opened).
      expect(glPosting.postBatchCostEntry.mock.calls[0][0]).toMatchObject({
        sourceDocumentType: 'ANIMAL_EXIT',
        documentNo: 'PIG-2025-0002',
      });
      glPosting.postBatchCostEntry.mockClear();
      await (service as any).postExitJournals(
        { ...animal, costing_start_date: '2027-01-01' },
        { disposal_type: 'DIED', disposal_date: '2026-10-20' },
        640,
        'tenant-1',
      );
      expect(posted()).toEqual(['BIO_MORTALITY_PREMATURE:640']);
    });

    it('a transfer posts nothing: she moves, she does not leave the books', async () => {
      await exit({ disposal_type: 'TRANSFERRED' }, 900);
      expect(exitService.clearOnExit).not.toHaveBeenCalled();
      expect(glPosting.postBatchCostEntry).not.toHaveBeenCalled();
    });

    it('posts nothing, and clears nothing, where a mapping it needs is not set up', async () => {
      glPosting.hasMapping.mockImplementation(
        async (_t: string, _c: string, type: string) =>
          type !== 'BIO_SALE_PROCEEDS',
      );
      await exit({ disposal_type: 'SOLD', disposal_value: 1000 }, 900);
      expect(exitService.clearOnExit).not.toHaveBeenCalled();
      expect(glPosting.postBatchCostEntry).not.toHaveBeenCalled();
    });
  });

  describe('dispose', () => {
    // E1: a sale, slaughter, transfer out or cull keeps the batch in step, as a death does.
    it('tells the batch when an animal leaves it other than by dying', async () => {
      const sow = {
        animal_id: 'a-1',
        company_id: 'comp-1',
        is_active: true,
        book_value: '3000.00',
        animal_code: 'PIG-2026-0001',
        current_batch_id: 'batch-1',
        current_stage_id: 'st',
        current_location_id: 'pen',
      };
      mockDbSelect
        .mockReturnValueOnce(found(sow))
        .mockReturnValueOnce(found({ ...sow, is_active: false }));
      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });
      mockDbInsert.mockReturnValue({ values: jest.fn().mockResolvedValue({}) });

      await service.dispose(
        'a-1',
        {
          disposal_type: 'SOLD',
          disposal_date: '2026-06-01',
          disposal_value: 3200,
        },
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(batchService.recordAnimalExit).toHaveBeenCalledWith(
        expect.objectContaining({
          animal_id: 'a-1',
          current_batch_id: 'batch-1',
        }),
        'SOLD',
        '2026-06-01',
        'tenant-123',
        { userId: 'user-1' },
      );
    });

    it('values a sale at what her batch gave up for her, ledgers it against that batch and journals it', async () => {
      const sow = {
        animal_id: 'a-1',
        company_id: 'comp-1',
        nob_id: 'nob-1',
        lob_id: 'lob-1',
        is_active: true,
        book_value: '300.00',
        animal_code: 'PIG-2026-0001',
        current_batch_id: 'batch-1',
        current_stage_id: 'st',
        current_location_id: 'pen',
      };
      mockDbSelect
        .mockReturnValueOnce(found(sow))
        .mockReturnValueOnce(found({ ...sow, is_active: false }));
      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });
      mockDbInsert.mockReturnValue({ values: jest.fn().mockResolvedValue({}) });
      jest.spyOn(service as any, 'exitStageId').mockResolvedValue(null);
      const journals = jest
        .spyOn(service as any, 'postExitJournals')
        .mockResolvedValue(undefined);
      batchService.recordAnimalExit.mockResolvedValueOnce({
        valueRelieved: 425.2,
        batch: {
          batch_id: 'batch-1',
          batch_no: 'BATCH-000140',
          stage_id: 'st-g',
        },
      });

      await service.dispose(
        'a-1',
        {
          disposal_type: 'SOLD',
          disposal_date: '2026-10-17',
          disposal_value: 500,
        },
        'tenant-123',
        { userId: 'user-1' },
      );

      const setArg = (mockDbUpdate.mock.results[0].value.set as jest.Mock).mock
        .calls[0][0];
      expect(Number(setArg.gain_loss_on_disposal)).toBeCloseTo(74.8, 4);
      const ledger = (mockDbInsert.mock.results[0].value.values as jest.Mock)
        .mock.calls[0][0];
      expect(ledger).toMatchObject({
        batch_id: 'batch-1',
        batch_no: 'BATCH-000140',
        cost_amount: '-425.2',
      });
      // The sale's journals are posted once, by postExitJournals, from the value her batch gave up (not her own column).
      expect(journals).toHaveBeenCalledTimes(1);
      expect(journals).toHaveBeenCalledWith(
        expect.objectContaining({ animal_code: 'PIG-2026-0001' }),
        expect.objectContaining({
          disposal_type: 'SOLD',
          disposal_date: '2026-10-17',
          disposal_value: 500,
        }),
        425.2,
        'tenant-123',
        { userId: 'user-1' },
      );
    });

    it('journals no sale for a slaughter', async () => {
      const pig = {
        animal_id: 'a-1',
        company_id: 'comp-1',
        is_active: true,
        book_value: '300.00',
        animal_code: 'PIG-1',
        current_batch_id: null,
      };
      mockDbSelect
        .mockReturnValueOnce(found(pig))
        .mockReturnValueOnce(found({ ...pig, is_active: false }));
      jest
        .spyOn(service as any, 'assertWithdrawalPeriodsElapsed')
        .mockResolvedValue(undefined);
      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });
      mockDbInsert.mockReturnValue({ values: jest.fn().mockResolvedValue({}) });

      await service.dispose(
        'a-1',
        { disposal_type: 'SLAUGHTERED', disposal_date: '2026-10-17' } as any,
        'tenant-123',
      );

      expect(batchService.postAnimalDisposalJournal).not.toHaveBeenCalled();
    });

    // E5, to BBP-1: out-of-production date, then a cull date not before it, a CULL reason, the weight and destination.
    describe('culling', () => {
      const sow = {
        animal_id: 'a-1',
        company_id: 'comp-1',
        is_active: true,
        book_value: '28000',
        animal_code: 'PIG-0024',
        current_batch_id: 'batch-1',
        out_of_production_date: '2026-09-20',
      };
      const cull = (over: object = {}) =>
        service.dispose(
          'a-1',
          {
            disposal_type: 'CULLED',
            disposal_date: '2026-10-01',
            disposal_reason_id: 'r-cull',
            exit_weight_kg: 210,
            disposal_destination: 'Abattoir',
            ...over,
          } as any,
          'tenant-123',
          { userId: 'user-1' },
        );
      const arrange = (
        animal: object,
        reason: object | null = { reason_id: 'r-cull', category: 'CULL' },
      ) => {
        mockDbSelect.mockReset(); // a refused cull leaves the reads it never made queued
        mockDbSelect.mockReturnValueOnce(found(animal));
        if (reason) mockDbSelect.mockReturnValueOnce(found(reason));
        mockDbSelect.mockReturnValueOnce(
          found({ ...animal, is_active: false, status: 'CULLED' }),
        );
        mockDbUpdate.mockReturnValue({
          set: jest
            .fn()
            .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
        });
        mockDbInsert.mockReturnValue({
          values: jest.fn().mockResolvedValue({}),
        });
      };

      it('closes the record with both dates, the weight and destination, writes her value off and tells the batch', async () => {
        arrange(sow);
        await cull();
        const setArg = (mockDbUpdate.mock.results[0].value.set as jest.Mock)
          .mock.calls[0][0];
        expect(setArg).toMatchObject({
          is_active: false,
          status: 'CULLED',
          disposal_type: 'CULLED',
          out_of_production_date: '2026-09-20',
          cull_date: '2026-10-01',
          exit_weight_kg: '210',
          disposal_destination: 'Abattoir',
        });
        const ledger = (mockDbInsert.mock.results[0].value.values as jest.Mock)
          .mock.calls[0][0];
        expect(ledger).toMatchObject({
          animal_id: 'a-1',
          quantity: '-1.0000',
          cost_amount: '-28000',
          status: 'CULLED',
        });
        expect(batchService.recordAnimalExit).toHaveBeenCalledWith(
          expect.objectContaining({ animal_id: 'a-1' }),
          'CULLED',
          '2026-10-01',
          'tenant-123',
          { userId: 'user-1' },
        );
      });

      it('refuses a cull before the out-of-production date, or with none', async () => {
        arrange(sow);
        await expect(cull({ disposal_date: '2026-09-10' })).rejects.toThrow(
          'before the out-of-production date 2026-09-20',
        );
        arrange({ ...sow, out_of_production_date: null });
        await expect(cull()).rejects.toThrow('taken out of production');
      });

      it('needs a CULL reason, the weight and the destination', async () => {
        arrange(sow, {
          reason_id: 'r-mrt',
          category: 'MORTALITY',
          reason_name: 'Pneumonia',
        });
        await expect(cull()).rejects.toThrow('not CULL');
        arrange(sow, null);
        await expect(cull({ disposal_reason_id: undefined })).rejects.toThrow(
          'needs its reason',
        );
        arrange(sow);
        await expect(cull({ exit_weight_kg: undefined })).rejects.toThrow(
          'weight at cull',
        );
        arrange(sow);
        await expect(cull({ disposal_destination: ' ' })).rejects.toThrow(
          'where the animal went',
        );
      });
    });

    it('computes gain_loss_on_disposal when book_value is set', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            book_value: '3000.00',
            animal_code: 'PIG-2026-0001',
          }),
        )
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            is_active: false,
            disposal_type: 'SOLD',
            status: 'SOLD',
            gain_loss_on_disposal: '200.00',
          }),
        );

      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });
      mockDbInsert.mockReturnValue({ values: jest.fn().mockResolvedValue({}) });

      const result = await service.dispose(
        'a-1',
        {
          disposal_type: 'SOLD',
          disposal_date: '2026-06-01',
          disposal_value: 3200,
        },
        'tenant-123',
        { userId: 'user-1' },
      );

      const setArg = (mockDbUpdate.mock.results[0].value.set as jest.Mock).mock
        .calls[0][0];
      expect(setArg.gain_loss_on_disposal).toBe('200');
      expect(setArg.is_active).toBe(false);
      expect(setArg.status).toBe('SOLD');
      expect(result.is_active).toBe(false);
    });

    it('leaves gain_loss_on_disposal null when book_value is not set', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ current_batch_id: null })) // DIED peeks at the batch to lock it first
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            book_value: null,
            animal_code: 'PIG-2026-0002',
          }),
        )
        .mockReturnValueOnce(found({ animal_id: 'a-1', is_active: false }));

      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });

      await service.dispose(
        'a-1',
        { disposal_type: 'DIED', disposal_date: '2026-06-01' },
        'tenant-123',
      );

      const setArg = (mockDbUpdate.mock.results[0].value.set as jest.Mock).mock
        .calls[0][0];
      expect(setArg.gain_loss_on_disposal).toBeNull();
      expect(setArg.status).toBe('DEAD');
    });

    it('refuses a death of a costed breeding asset recorded without her weight at death (TDD row 10)', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ current_batch_id: 'batch-1' })) // peek
        .mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              for: jest.fn().mockResolvedValue([{ batch_id: 'batch-1' }]),
            }),
          }),
        }) // batch lock
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            current_batch_id: 'batch-1',
            animal_code: 'PF-SOW-01',
            costing_start_date: '2025-04-07',
          }),
        );
      await expect(
        service.dispose(
          'a-1',
          {
            disposal_type: 'DIED',
            disposal_date: '2026-06-01',
            notes: 'found dead',
          } as any,
          'tenant-123',
          { userId: 'user-1' },
        ),
      ).rejects.toThrow(/weight at death/);
    });

    it('posts a death inside an ACTIVE batch through the batch mortality path, not a bare register flip', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ current_batch_id: 'batch-1' })) // peek
        .mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              for: jest.fn().mockResolvedValue([{ batch_id: 'batch-1' }]),
            }),
          }),
        }) // batch lock
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            current_batch_id: 'batch-1',
            animal_code: 'PIG-2026-0006',
          }),
        )
        .mockReturnValueOnce(
          found({ reason_id: 'r-mrt-007', category: 'MORTALITY' }),
        )
        .mockReturnValueOnce(found({ status: 'ACTIVE' })) // batch status
        .mockReturnValueOnce(found({ animal_id: 'a-1', is_active: false })); // findOne
      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });

      await service.dispose(
        'a-1',
        {
          disposal_type: 'DIED',
          disposal_date: '2026-06-01',
          disposal_reason_id: 'r-mrt-007',
          notes: 'found dead',
        },
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(batchService.addTransaction).toHaveBeenCalledWith(
        'batch-1',
        expect.objectContaining({
          transaction_type: 'MORTALITY',
          quantity: 1,
          animal_id: 'a-1',
          transaction_date: '2026-06-01',
          mortality_detail: { reason_id: 'r-mrt-007' },
        }),
        'tenant-123',
        { userId: 'user-1' },
      );
    });

    it('rejects disposing an already-disposed animal', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({
          animal_id: 'a-1',
          is_active: false,
          animal_code: 'PIG-2026-0003',
        }),
      );

      await expect(
        service.dispose(
          'a-1',
          { disposal_type: 'SOLD', disposal_date: '2026-06-01' },
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    // Reason Master Template (Master Templates/, 2026-09-21): MORTALITY/CULL
    // reasons attach here — the two tests below cover the new disposal_reason_id
    // validation in dispose().
    it('stores disposal_reason_id when the reason is a matching MORTALITY code', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ current_batch_id: null })) // DIED peeks at the batch to lock it first
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            book_value: null,
            animal_code: 'PIG-2026-0004',
          }),
        )
        .mockReturnValueOnce(
          found({ reason_id: 'r-mrt-007', category: 'MORTALITY' }),
        )
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            is_active: false,
            disposal_reason_id: 'r-mrt-007',
          }),
        );
      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });

      await service.dispose(
        'a-1',
        {
          disposal_type: 'DIED',
          disposal_date: '2026-06-01',
          disposal_reason_id: 'r-mrt-007',
        },
        'tenant-123',
      );

      const setArg = (mockDbUpdate.mock.results[0].value.set as jest.Mock).mock
        .calls[0][0];
      expect(setArg.disposal_reason_id).toBe('r-mrt-007');
    });

    it('rejects a DIED disposal against a non-MORTALITY reason', async () => {
      mockDbSelect
        .mockReturnValueOnce(found({ current_batch_id: null })) // DIED peeks at the batch to lock it first
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            book_value: null,
            animal_code: 'PIG-2026-0005',
          }),
        )
        .mockReturnValueOnce(
          found({
            reason_id: 'r-cul-005',
            category: 'CULL',
            reason_name: 'Leg / Feet / Structural Unsoundness',
          }),
        );

      await expect(
        service.dispose(
          'a-1',
          {
            disposal_type: 'DIED',
            disposal_date: '2026-06-01',
            disposal_reason_id: 'r-cul-005',
          },
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    const joinedMedicationRows = (rows: any[]) => ({
      from: jest.fn().mockReturnValue({
        innerJoin: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue(rows) }),
      }),
    });

    it('blocks SLAUGHTERED disposal when a medicine withdrawal period has not elapsed', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            book_value: null,
            animal_code: 'PIG-2026-0004',
          }),
        )
        .mockReturnValueOnce(
          joinedMedicationRows([
            {
              item_id: 'item-med',
              item_name: 'Amoxicillin',
              item_type: 'MEDICINE',
              withdrawal_days: 10,
              administered_date: '2026-06-05',
            },
          ]),
        )
        .mockReturnValueOnce(joinedTreatmentRows([]));

      await expect(
        service.dispose(
          'a-1',
          { disposal_type: 'SLAUGHTERED', disposal_date: '2026-06-10' },
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows SLAUGHTERED disposal once the withdrawal period has elapsed', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            book_value: null,
            animal_code: 'PIG-2026-0005',
          }),
        )
        .mockReturnValueOnce(
          joinedMedicationRows([
            {
              item_id: 'item-med',
              item_name: 'Amoxicillin',
              item_type: 'MEDICINE',
              withdrawal_days: 10,
              administered_date: '2026-05-01',
            },
          ]),
        )
        .mockReturnValueOnce(joinedTreatmentRows([]))
        .mockReturnValueOnce(
          found({ animal_id: 'a-1', is_active: false, status: 'SLAUGHTERED' }),
        );

      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });

      const result = await service.dispose(
        'a-1',
        { disposal_type: 'SLAUGHTERED', disposal_date: '2026-06-10' },
        'tenant-123',
      );

      expect(result.status).toBe('SLAUGHTERED');
    });

    it('allows SLAUGHTERED disposal when no medication has ever been logged', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            is_active: true,
            book_value: null,
            animal_code: 'PIG-2026-0006',
          }),
        )
        .mockReturnValueOnce(joinedMedicationRows([]))
        .mockReturnValueOnce(joinedTreatmentRows([]))
        .mockReturnValueOnce(
          found({ animal_id: 'a-1', is_active: false, status: 'SLAUGHTERED' }),
        );

      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });

      const result = await service.dispose(
        'a-1',
        { disposal_type: 'SLAUGHTERED', disposal_date: '2026-06-10' },
        'tenant-123',
      );

      expect(result.status).toBe('SLAUGHTERED');
    });
  });

  describe('getBioAssetLedger', () => {
    it('returns ledger entries ordered by posting_date', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({ animal_id: 'a-1', animal_code: 'PIG-2026-0001' }),
        ) // findOne check
        .mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              orderBy: jest.fn().mockResolvedValue([
                {
                  entry_id: 'e-1',
                  entry_type: 'ACQUISITION',
                  cost_amount: '3000.0000',
                  posting_date: '2026-01-01',
                },
                {
                  entry_id: 'e-2',
                  entry_type: 'DISPOSAL',
                  cost_amount: '-3000.0000',
                  posting_date: '2026-06-01',
                },
              ]),
            }),
          }),
        })
        // Her parity history: not a female on the register here, so no services are read.
        .mockReturnValueOnce({
          from: jest
            .fn()
            .mockReturnValue({ where: jest.fn().mockResolvedValue([]) }),
        })
        // Her stage history: one move into Quarantine on 1 Jan.
        .mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                orderBy: jest.fn().mockResolvedValue([
                  {
                    animal_id: 'a-1',
                    event_date: '2026-01-01',
                    stage_code: 'QUARANTINE',
                    stage_name: 'Quarantine',
                  },
                ]),
              }),
            }),
          }),
        });

      const entries = await service.getBioAssetLedger('a-1');
      expect(entries).toHaveLength(2);
      expect((entries[0] as { entry_type?: string }).entry_type).toBe(
        'ACQUISITION',
      );
      expect((entries[1] as { entry_type?: string }).entry_type).toBe(
        'DISPOSAL',
      );
      // Each posting says the stage she was in on its date; no parity for an animal that is not a female.
      expect(
        entries.map((e) => [
          (e as { parity_number?: number | null }).parity_number,
          (e as { stage_name?: string }).stage_name,
        ]),
      ).toEqual([
        [null, 'Quarantine'],
        [null, 'Quarantine'],
      ]);
    });
  });

  describe('lookupByTag', () => {
    // breed, stage, batch, pen, and the pen's farm
    const lookupQuery = (rows: any[]) => {
      const query: any = {
        leftJoin: jest.fn(() => query),
        where: jest.fn(() => query),
        limit: jest.fn().mockResolvedValue(rows),
      };
      return { from: jest.fn(() => query), query };
    };

    it('resolves an animal matching RFID tag and returns active withdrawal checks', async () => {
      const lookup = lookupQuery([
        {
          animal: {
            animal_id: 'a-1',
            rfid_tag: 'RFID-12345',
            animal_code: 'PIG-2026-0001',
          },
          breed: { breed_name: 'Yorkshire' },
          stage: { stage_name: 'Gilt' },
          batch: { batch_no: 'BATCH-01' },
          pen: { code: 'PEN-04', name: 'Farrowing pen 4' },
          farm: { code: 'FARM-01', name: 'Home farm' },
        },
      ]);
      mockDbSelect
        .mockReturnValueOnce({ from: lookup.from })
        .mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockResolvedValue([]),
            }),
          }),
        })
        .mockReturnValueOnce(joinedTreatmentRows([]));

      const res = await service.lookupByTag('RFID-12345', 'tenant-123');

      expect(res.animal_id).toBe('a-1');
      expect(res.breed_name).toBe('Yorkshire');
      expect(res.stage_name).toBe('Gilt');
      expect(res.hasActiveWithdrawal).toBe(false);
      expect(lookup.query.leftJoin).toHaveBeenCalledTimes(5);
      // A scanned label says where to find her: the pen and its farm.
      expect(res).toMatchObject({
        batch_no: 'BATCH-01',
        location_code: 'PEN-04',
        location_name: 'Farrowing pen 4',
        farm_name: 'Home farm',
      });
    });

    it('returns no pen or farm for an animal with no location', async () => {
      mockDbSelect
        .mockReturnValueOnce({
          from: lookupQuery([
            {
              animal: { animal_id: 'a-2', animal_code: 'PIG-2026-0002' },
              breed: null,
              stage: null,
              batch: null,
              pen: null,
              farm: null,
            },
          ]).from,
        })
        .mockReturnValueOnce({
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockResolvedValue([]),
            }),
          }),
        })
        .mockReturnValueOnce(joinedTreatmentRows([]));

      const res = await service.lookupByTag('PIG-2026-0002', 'tenant-123');

      expect(res).toMatchObject({
        location_code: null,
        location_name: null,
        farm_name: null,
      });
    });

    it('refuses a code that matches no animal in scope with a 404', async () => {
      mockDbSelect.mockReturnValueOnce({ from: lookupQuery([]).from });

      await expect(service.lookupByTag('NOPE-1', 'tenant-123')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('rejects an empty tag string', async () => {
      await expect(service.lookupByTag('   ', 'tenant-123')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('transitionStage', () => {
    it('refuses an animal with no Batch or physical location before writing', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({
          animal_id: 'a-unplaced',
          company_id: 'comp-1',
          nob_id: 'nob-1',
          lob_id: 'lob-1',
          breed_id: 'breed-1',
          animal_code: 'PIG-2026-0099',
          is_active: true,
          current_stage_id: null,
          current_batch_id: null,
          current_location_id: null,
        }),
      );

      await expect(
        service.transitionStage(
          'a-unplaced',
          { to_stage_id: 'stage-2', transition_date: '2026-09-15' },
          'tenant-123',
        ),
      ).rejects.toThrow(/Registered Animals Batch/i);
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it.each([
      ['location', { to_location_id: 'pen-other-farm' }],
      ['Batch', { to_batch_id: 'batch-other-farm' }],
    ])(
      'does not let stage transition move an animal to another %s',
      async (_field, destination) => {
        mockDbSelect.mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            animal_code: 'PIG-2026-0001',
            is_active: true,
            current_batch_id: 'batch-1',
            current_location_id: 'pen-1',
            current_stage_id: 'stage-1',
          }),
        );

        await expect(
          service.transitionStage(
            'a-1',
            {
              to_stage_id: 'stage-2',
              ...destination,
              transition_date: '2026-09-15',
            },
            'tenant-123',
          ),
        ).rejects.toThrow(/transfer/i);
        expect(mockDbUpdate).not.toHaveBeenCalled();
      },
    );

    it('refuses an animal attached to a Count Only Batch', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            breed_id: 'breed-1',
            animal_code: 'PIG-2026-0001',
            is_active: true,
            current_stage_id: null,
            current_batch_id: 'batch-count',
            current_location_id: null,
          }),
        )
        .mockReturnValueOnce(
          found({
            stage_id: 'stage-2',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            is_active: true,
          }),
        )
        .mockReturnValueOnce(
          found({
            batch_id: 'batch-count',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            farm_id: 'farm-1',
            breed_id: 'breed-1',
            animal_tracking: 'COUNT_ONLY',
          }),
        );

      await expect(
        service.transitionStage(
          'a-1',
          { to_stage_id: 'stage-2', transition_date: '2026-09-15' },
          'tenant-123',
        ),
      ).rejects.toThrow(/Count Only/i);
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it('refuses a Batch and location that resolve to different farms', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            breed_id: 'breed-1',
            animal_code: 'PIG-2026-0001',
            is_active: true,
            current_stage_id: null,
            current_batch_id: 'batch-1',
            current_location_id: 'pen-2',
          }),
        )
        .mockReturnValueOnce(
          found({
            stage_id: 'stage-2',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            is_active: true,
          }),
        )
        .mockReturnValueOnce(
          found({
            batch_id: 'batch-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            farm_id: 'farm-1',
            breed_id: 'breed-1',
            animal_tracking: 'REGISTERED',
          }),
        )
        .mockReturnValueOnce(
          found({
            location_id: 'pen-2',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            farm_id: 'farm-2',
            parent_location_id: 'shed-2',
            location_type: 'PEN',
          }),
        );

      await expect(
        service.transitionStage(
          'a-1',
          { to_stage_id: 'stage-2', transition_date: '2026-09-15' },
          'tenant-123',
        ),
      ).rejects.toThrow(/same farm/i);
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it('requires the destination Stage to match the animal company, NOB and LOB', async () => {
      let captured: any;
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-pig',
            breed_id: 'breed-1',
            animal_code: 'PIG-2026-0001',
            is_active: true,
            current_stage_id: null,
            current_batch_id: 'batch-1',
            current_location_id: null,
          }),
        )
        .mockReturnValueOnce({
          from: () => ({
            where: (condition: any) => {
              captured = condition;
              return { limit: async () => [] };
            },
          }),
        });

      await expect(
        service.transitionStage(
          'a-1',
          { to_stage_id: 'stage-other-lob', transition_date: '2026-09-15' },
          'tenant-123',
        ),
      ).rejects.toThrow(NotFoundException);

      const rendered = new MySqlDialect().sqlToQuery(captured);
      expect(rendered.params).toEqual(
        expect.arrayContaining(['tenant-123', 'comp-1', 'nob-1', 'lob-pig']),
      );
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it('requires the Breed profile to match the animal company, NOB and LOB', async () => {
      let captured: any;
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-pig',
            breed_id: 'breed-other-lob',
            animal_code: 'PIG-2026-0001',
            is_active: true,
            current_stage_id: null,
            current_batch_id: 'batch-1',
            current_location_id: null,
          }),
        )
        .mockReturnValueOnce(
          found({
            stage_id: 'stage-2',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-pig',
            is_active: true,
          }),
        )
        .mockReturnValueOnce(
          found({
            batch_id: 'batch-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-pig',
            farm_id: 'farm-1',
            breed_id: 'breed-other-lob',
            animal_tracking: 'REGISTERED',
          }),
        )
        .mockReturnValueOnce(
          found({
            location_id: 'farm-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-pig',
            location_type: 'FARM',
            parent_location_id: null,
            is_active: true,
          }),
        )
        .mockReturnValueOnce({
          from: () => ({
            where: (condition: any) => {
              captured = condition;
              return { limit: async () => [] };
            },
          }),
        });

      await expect(
        service.transitionStage(
          'a-1',
          { to_stage_id: 'stage-2', transition_date: '2026-09-15' },
          'tenant-123',
        ),
      ).rejects.toThrow(/Breed/);

      const rendered = new MySqlDialect().sqlToQuery(captured);
      expect(rendered.params).toEqual(
        expect.arrayContaining([
          'breed-other-lob',
          'tenant-123',
          'comp-1',
          'nob-1',
          'lob-pig',
        ]),
      );
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it('advances an animal stage while preserving its validated placement', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            breed_id: 'breed-1',
            animal_code: 'PIG-2026-0001',
            is_active: true,
            gender: 'F',
            current_stage_id: 'st-gilt',
            current_location_id: 'loc-1',
            current_batch_id: 'batch-1',
            parity_count: 0,
            entry_date: '2026-01-01',
          }),
        ) // findOne
        .mockReturnValueOnce(
          found({
            stage_id: 'st-flush',
            stage_code: 'FLUSH_SERVICE',
            stage_name: 'Flush and Service',
          }),
        ) // destStage check
        .mockReturnValueOnce(
          found({
            stage_id: 'st-gilt',
            min_days_before_move: 10,
            stage_name: 'Gilt Grower',
          }),
        ) // currentStage check
        .mockReturnValueOnce(
          found({
            batch_id: 'batch-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            farm_id: 'farm-1',
            breed_id: 'breed-1',
            animal_tracking: 'REGISTERED',
          }),
        ) // effective Batch
        .mockReturnValueOnce(
          found({
            location_id: 'loc-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            farm_id: 'farm-1',
            parent_location_id: 'shed-1',
            location_type: 'PEN',
          }),
        ) // effective location
        .mockReturnValueOnce(
          found({
            location_id: 'farm-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            location_type: 'FARM',
            parent_location_id: null,
            is_active: true,
          }),
        ) // active farm
        .mockReturnValueOnce(
          found({
            breed_id: 'breed-1',
            tenant_id: 'tenant-123',
            company_id: 'comp-1',
            nob_id: 'nob-1',
            lob_id: 'lob-1',
            location_id: 'farm-1',
            is_active: true,
          }),
        ) // farm-specific breed profile
        .mockReturnValueOnce(
          found({
            animal_id: 'a-1',
            current_stage_id: 'st-flush',
            current_location_id: 'loc-1',
          }),
        ); // findOne return

      mockDbUpdate.mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue({}) }),
      });

      const res = await service.transitionStage(
        'a-1',
        {
          to_stage_id: 'st-flush',
          transition_date: '2026-03-01',
          reason: 'Service ready',
        },
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(res.current_stage_id).toBe('st-flush');
      expect(res.current_location_id).toBe('loc-1');
      // The stage moved to gets the batch's scheduler, or it has no data entry and is missing from the strip.
      expect(
        module.get(BatchService).openSchedulerForAnimalStage,
      ).toHaveBeenCalledWith('batch-1', 'st-flush', 'tenant-123', {
        userId: 'user-1',
      });
    });

    it('refuses a stage that is set to the other sex', async () => {
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-10',
            company_id: 'comp-1',
            animal_code: 'PIG-0010',
            is_active: true,
            gender: 'M',
            current_stage_id: 'st-boar',
            current_batch_id: 'batch-1',
            entry_date: '2026-01-01',
          }),
        )
        .mockReturnValueOnce(
          found({
            stage_id: 'st-gest',
            stage_code: 'GESTATION',
            stage_name: 'Gestation',
            applicable_gender: 'F',
          }),
        );

      await expect(
        service.transitionStage(
          'a-10',
          { to_stage_id: 'st-gest', transition_date: '2026-06-01' },
          'tenant-123',
        ),
      ).rejects.toThrow(
        "Stage 'Gestation' is for female animals only; PIG-0010 is male.",
      );
    });

    it('counts the minimum days from when the animal entered its current stage, not from joining the farm', async () => {
      const movementLog = module.get(AnimalMovementLogService) as any;
      movementLog.stageEnteredOn.mockResolvedValueOnce('2026-05-30'); // entered 2 days before the move
      mockDbSelect
        .mockReturnValueOnce(
          found({
            animal_id: 'a-2',
            company_id: 'comp-1',
            animal_code: 'PIG-2026-0002',
            is_active: true,
            gender: 'F',
            current_stage_id: 'st-lact',
            current_location_id: 'loc-1',
            current_batch_id: 'batch-1',
            parity_count: 2,
            entry_date: '2025-01-01', // a year on the farm
          }),
        )
        .mockReturnValueOnce(
          found({
            stage_id: 'st-dry',
            stage_code: 'DRY_SOW',
            stage_name: 'Dry Sow',
          }),
        )
        .mockReturnValueOnce(
          found({
            stage_id: 'st-lact',
            stage_code: 'LACTATION',
            stage_name: 'Lactation',
            min_days_before_move: 28,
          }),
        );

      await expect(
        service.transitionStage(
          'a-2',
          { to_stage_id: 'st-dry', transition_date: '2026-06-01' },
          'tenant-123',
        ),
      ).rejects.toThrow('Minimum duration of 28 days');
      expect(movementLog.stageEnteredOn).toHaveBeenCalledWith(
        'a-2',
        'tenant-123',
      );
    });

    it.each(['WEANING', 'DRY_PERIOD', 'GESTATION', 'FLUSH'])(
      'leaves parity alone when a sow moves out of farrowing to %s (it completes at weaning)',
      async (destination) => {
        let captured: any = null;
        mockDbSelect
          .mockReturnValueOnce(
            found({
              animal_id: 'a-2',
              company_id: 'comp-1',
              nob_id: 'nob-1',
              lob_id: 'lob-1',
              breed_id: 'breed-1',
              animal_code: 'PIG-2026-0002',
              is_active: true,
              gender: 'F',
              current_stage_id: 'st-farrow',
              current_location_id: 'loc-1',
              current_batch_id: 'batch-1',
              parity_count: 2,
              entry_date: '2026-01-01',
            }),
          ) // findOne — no current_stage: animal_register has no such column
          .mockReturnValueOnce(
            found({
              stage_id: 'st-wean',
              stage_code: destination,
              stage_name: 'Weaning',
            }),
          ) // destStage
          .mockReturnValueOnce(
            found({
              stage_id: 'st-farrow',
              stage_code: 'FARROWING',
              stage_name: 'Farrowing',
              min_days_before_move: 1,
            }),
          ) // currentStage
          .mockReturnValueOnce(
            found({
              batch_id: 'batch-1',
              tenant_id: 'tenant-123',
              company_id: 'comp-1',
              nob_id: 'nob-1',
              lob_id: 'lob-1',
              farm_id: 'farm-1',
              breed_id: 'breed-1',
              animal_tracking: 'REGISTERED',
            }),
          )
          .mockReturnValueOnce(
            found({
              location_id: 'loc-1',
              tenant_id: 'tenant-123',
              company_id: 'comp-1',
              nob_id: 'nob-1',
              lob_id: 'lob-1',
              farm_id: 'farm-1',
              parent_location_id: 'shed-1',
              location_type: 'PEN',
            }),
          )
          .mockReturnValueOnce(
            found({
              location_id: 'farm-1',
              tenant_id: 'tenant-123',
              company_id: 'comp-1',
              nob_id: 'nob-1',
              lob_id: 'lob-1',
              location_type: 'FARM',
              parent_location_id: null,
              is_active: true,
            }),
          )
          .mockReturnValueOnce(
            found({
              breed_id: 'breed-1',
              tenant_id: 'tenant-123',
              company_id: 'comp-1',
              nob_id: 'nob-1',
              lob_id: 'lob-1',
              location_id: 'farm-1',
              is_active: true,
            }),
          )
          .mockReturnValueOnce(found({ animal_id: 'a-2', parity_count: 3 })); // findOne return

        mockDbUpdate.mockReturnValue({
          set: jest.fn((v: any) => {
            captured = v;
            return { where: jest.fn().mockResolvedValue({}) };
          }),
        });

        await service.transitionStage(
          'a-2',
          { to_stage_id: 'st-wean', transition_date: '2026-06-01' },
          'tenant-123',
          { userId: 'user-1' },
        );

        expect(captured).not.toHaveProperty('parity_count');
      },
    );

    it('moves every selected animal in one bulk call', async () => {
      // Tail-enders left behind by a batch move are a routine group, not a
      // one-off: moving them meant opening the modal once per animal.
      const single = jest
        .spyOn(service, 'transitionStage')
        .mockResolvedValue({ animal_id: 'ok' } as any);

      const result = await service.bulkTransitionStage(
        {
          animal_ids: ['a-1', 'a-2', 'a-3'],
          to_stage_id: 'st-flush',
          transition_date: '2026-09-01',
        } as any,
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(single).toHaveBeenCalledTimes(3);
      expect(result.moved).toBe(3);
      expect(result.failed).toHaveLength(0);
    });

    it('reports the animals it could not move without blocking the rest', async () => {
      // One animal short of its minimum days must not stop the others.
      jest
        .spyOn(service, 'transitionStage')
        .mockResolvedValueOnce({ animal_id: 'a-1' } as any)
        .mockRejectedValueOnce(
          new BadRequestException('Minimum duration of 90 days required'),
        )
        .mockResolvedValueOnce({ animal_id: 'a-3' } as any);

      const result = await service.bulkTransitionStage(
        {
          animal_ids: ['a-1', 'a-2', 'a-3'],
          to_stage_id: 'st-flush',
          transition_date: '2026-09-01',
        } as any,
        'tenant-123',
        { userId: 'user-1' },
      );

      expect(result.moved).toBe(2);
      expect(result.failed).toEqual([
        { animal_id: 'a-2', reason: 'Minimum duration of 90 days required' },
      ]);
    });

    it('rejects an empty selection rather than silently doing nothing', async () => {
      await expect(
        service.bulkTransitionStage(
          {
            animal_ids: [],
            to_stage_id: 'st-flush',
            transition_date: '2026-09-01',
          } as any,
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects transition of disposed animals', async () => {
      mockDbSelect.mockReturnValueOnce(
        found({
          animal_id: 'a-1',
          animal_code: 'PIG-2026-0001',
          is_active: false,
          status: 'SOLD',
        }),
      );

      await expect(
        service.transitionStage(
          'a-1',
          { to_stage_id: 'st-2', transition_date: '2026-03-01' },
          'tenant-123',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
