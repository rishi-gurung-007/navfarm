import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { transactionCls } from '../../../test-utils/transaction-cls';
import * as schema from '../../../core/database/schema';
import { AnimalBookValueService } from '../../inventory/bio-asset-ledger/animal-book-value.service';
import { GlPostingService } from '../../finance/journal/gl-posting.service';
import { LitterCostService } from './litter-cost.service';

describe('LitterCostService', () => {
  let service: LitterCostService;
  const rows = new Map<unknown, unknown[]>();
  const inserted: any[] = [];
  const sets: any[] = [];
  const chain = (result: unknown[]) => {
    const self: any = {
      from: () => self,
      where: () => self,
      limit: () => self,
      orderBy: () => self,
      groupBy: () => self,
      innerJoin: () => self,
      then: (ok: any, err: any) => Promise.resolve(result).then(ok, err),
    };
    return self;
  };
  const db = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(rows.get(t) ?? []) })),
    insert: jest.fn(() => ({
      values: jest.fn((v: any) => {
        inserted.push(v);
        return Promise.resolve({});
      }),
    })),
    update: jest.fn(() => ({
      set: jest.fn((v: any) => {
        sets.push(v);
        return { where: jest.fn().mockResolvedValue({}) };
      }),
    })),
  };
  const refresh = jest.fn();
  const gl = {
    postBatchCostEntry: jest.fn(),
    animalAssetAccountId: jest.fn().mockResolvedValue(undefined),
    animalAssetAccountIds: jest.fn().mockResolvedValue(new Map()),
    hasMapping: jest.fn().mockResolvedValue(false),
    mappedAccount: jest.fn().mockResolvedValue(undefined),
  };
  const farrow: any = {
    farrow_id: 'f1',
    batch_id: 'b-sows',
    piglet_batch_id: 'b-lot',
    farrowing_date: '2026-10-05',
    piglet_lot_no: 'LOT-1',
  };
  const sow: any = {
    animal_id: 'sow-1',
    animal_code: 'SOW-1',
    item_id: 'item-sow',
  };

  beforeEach(async () => {
    rows.clear();
    inserted.length = 0;
    sets.length = 0;
    refresh.mockClear();
    gl.postBatchCostEntry.mockReset();
    gl.hasMapping.mockReset().mockResolvedValue(false);
    gl.mappedAccount.mockReset().mockResolvedValue(undefined);
    gl.animalAssetAccountId.mockReset().mockResolvedValue(undefined);
    gl.animalAssetAccountIds.mockReset().mockResolvedValue(new Map());
    const moduleRef = await Test.createTestingModule({
      providers: [
        LitterCostService,
        { provide: ClsService, useValue: transactionCls(db) },
        {
          provide: AnimalBookValueService,
          useValue: { refreshCache: refresh },
        },
        { provide: GlPostingService, useValue: gl },
      ],
    }).compile();
    service = moduleRef.get(LitterCostService);
    rows.set(schema.batchBioAssetState, [
      { nca_book_value: '100', stage: 'PREMATURE' },
    ]);
    rows.set(schema.batchHeader, [
      {
        batch_id: 'b',
        batch_no: 'BATCH-1',
        company_id: 'co',
        nob_id: 'n',
        lob_id: 'l',
      },
    ]);
    costs({ own: 0, shared: 0 }, { own: 60, shared: 0 });
  });

  // What the sow holds capitalised in each window: the pregnancy window (mating to the day before the farrowing) and the lactation window (from the farrowing, 5 Oct).
  type Held = { own: number; shared: number };
  const costs = (pregnancy: Held, lactation: Held) =>
    jest
      .spyOn(service, 'capitalisedLactationCost')
      .mockImplementation(async (_s, _b, from) =>
        from === '2026-10-05' ? lactation : pregnancy,
      );
  const already = (lactation: number, pregnancy = 0) =>
    jest
      .spyOn(service, 'alreadyAllocated')
      .mockImplementation(async (_lot, _t, kind) =>
        kind === 'BIRTH' ? pregnancy : lactation,
      );
  const lotEntry = () =>
    rows.set(schema.bioAssetLedger, [{ item_id: 'item-piglet' }]);

  it('moves only what the sow has still to hand over: the first move takes it all', async () => {
    already(0);
    lotEntry();
    const r = await service.allocate(
      farrow,
      sow,
      { asOf: '2026-10-12', divisor: 10 },
      't',
    );
    expect(r.moved).toBe(60);
    expect(
      inserted[0].map((e: any) => [e.animal_id, Number(e.cost_amount)]),
    ).toEqual([
      ['sow-1', -60],
      [null, 60],
    ]);
    expect(refresh).toHaveBeenCalledWith(['sow-1']);
  });

  it("a later move (the weaning, after gilts were picked) takes only the part not moved before, and spreads the litter's whole cost over the piglets", async () => {
    already(36);
    lotEntry(); // 36 went with the gilts picked earlier; she has now handed 60 in all
    const r = await service.allocate(
      farrow,
      sow,
      { asOf: '2026-11-02', divisor: 12 },
      't',
    );
    expect(r.moved).toBe(24);
    expect(Number(r.perPiglet)).toBeCloseTo(5, 6); // (36 + 24) / 12
    expect(inserted[0].map((e: any) => Number(e.cost_amount))).toEqual([
      -24, 24,
    ]);
  });

  it('moves nothing when it has all been moved already, or there are no piglets to spread it over', async () => {
    already(60);
    lotEntry();
    expect(
      (
        await service.allocate(
          farrow,
          sow,
          { asOf: '2026-11-02', divisor: 12 },
          't',
        )
      ).moved,
    ).toBe(0);
    already(0);
    expect(
      (
        await service.allocate(
          farrow,
          sow,
          { asOf: '2026-11-02', divisor: 0 },
          't',
        )
      ).moved,
    ).toBe(0);
    expect(inserted).toEqual([]);
  });

  it('previews what is pending without writing, capped by what her batch carries', async () => {
    already(10);
    expect(await service.pending(farrow, sow, '2026-10-12', 't')).toBe(50);
    rows.set(schema.batchBioAssetState, [
      { nca_book_value: '20', stage: 'PREMATURE' },
    ]);
    expect(await service.pending(farrow, sow, '2026-10-12', 't')).toBe(20);
    expect(inserted).toEqual([]);
  });

  describe("all of the sow's cost moves to the litter at the weaning, over the piglets weaned (3 Dec 2026)", () => {
    const born: any = {
      ...farrow,
      company_id: 'co',
      breeding_id: 'br-1',
      farrowing_date: '2026-10-05',
    };
    beforeEach(() => {
      rows.set(schema.breedingRecord, [{ d: '2026-06-11' }]);
      already(0);
      lotEntry();
    });

    it('moves the pregnancy window (mating to the day before the farrowing) and the lactation window, dated the weaning, each journalled', async () => {
      const cap = costs({ own: 90, shared: 0 }, { own: 30, shared: 0 });
      jest.spyOn(service, 'totalAllocated').mockResolvedValue(120);
      gl.animalAssetAccountId.mockResolvedValue('acct-sow');
      gl.postBatchCostEntry.mockResolvedValue({ journal_no: 'JE-000150' });
      const r = await service.allocate(
        born,
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(cap).toHaveBeenCalledWith(
        sow,
        'b-sows',
        '2026-06-11',
        '2026-10-04',
        't',
      );
      expect(cap).toHaveBeenCalledWith(
        sow,
        'b-sows',
        '2026-10-05',
        '2026-10-26',
        't',
      );
      expect(r).toMatchObject({ moved: 120, journal: 'JE-000150' });
      expect(Number(r.perPiglet)).toBeCloseTo(12, 6); // 120 over the 10 weaned
      expect(
        inserted.map((rowsOf: any[]) =>
          rowsOf.map((e: any) => [
            e.animal_id,
            Number(e.cost_amount),
            e.document_type,
            e.posting_date,
          ]),
        ),
      ).toEqual([
        [
          ['sow-1', -90, 'LITTER_BIRTH_COST', '2026-10-26'],
          [null, 90, 'LITTER_BIRTH_COST', '2026-10-26'],
        ],
        [
          ['sow-1', -30, 'LITTER_COST', '2026-10-26'],
          [null, 30, 'LITTER_COST', '2026-10-26'],
        ],
      ]);
      expect(
        gl.postBatchCostEntry.mock.calls.map((c) => [
          c[0].amount,
          c[0].postingDate,
          c[0].creditAccountId,
        ]),
      ).toEqual([
        [90, '2026-10-26', 'acct-sow'],
        [30, '2026-10-26', 'acct-sow'],
      ]);
      expect(gl.postBatchCostEntry.mock.calls[0][0].description).toContain(
        "SOW-1's pregnancy cost to her litter LOT-1 (mating to farrowing",
      );
    });

    it('takes the pregnancy window from 116 days before the farrowing when no mating is named', async () => {
      const cap = costs({ own: 0, shared: 0 }, { own: 0, shared: 0 });
      await service.allocate(
        { ...born, breeding_id: null },
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(cap).toHaveBeenCalledWith(
        sow,
        'b-sows',
        '2026-06-11',
        '2026-10-04',
        't',
      );
    });

    it('after a gilt was picked before the weaning, the weaning moves only what was not moved then, and the cost per piglet is the whole over the piglets weaned', async () => {
      costs({ own: 90, shared: 0 }, { own: 30, shared: 0 });
      already(10, 90); // the gilt's pick moved the pregnancy cost and 10 of the lactation cost
      jest.spyOn(service, 'totalAllocated').mockResolvedValue(120);
      const r = await service.allocate(
        born,
        sow,
        { asOf: '2026-10-26', divisor: 12 },
        't',
      );
      expect(r.moved).toBe(20);
      expect(
        inserted.map((rowsOf: any[]) =>
          rowsOf.map((e: any) => [e.document_type, Number(e.cost_amount)]),
        ),
      ).toEqual([
        [
          ['LITTER_COST', -20],
          ['LITTER_COST', 20],
        ],
      ]);
      expect(Number(r.perPiglet)).toBeCloseTo(10, 6); // 120 / 12
    });

    it('moves nothing when all has been moved, and a litter that never carried cost has no cost per piglet', async () => {
      costs({ own: 0, shared: 0 }, { own: 0, shared: 0 });
      jest.spyOn(service, 'totalAllocated').mockResolvedValue(0);
      const r = await service.allocate(
        born,
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(r.moved).toBe(0);
      expect(r.perPiglet).toBeNull();
      expect(gl.postBatchCostEntry).not.toHaveBeenCalled();
    });

    it('previews both windows as pending, capped by what her batch carries', async () => {
      costs({ own: 50, shared: 0 }, { own: 30, shared: 0 });
      expect(await service.pending(born, sow, '2026-10-26', 't')).toBe(80);
      rows.set(schema.batchBioAssetState, [
        { nca_book_value: '70', stage: 'PREMATURE' },
      ]);
      expect(await service.pending(born, sow, '2026-10-26', 't')).toBe(70);
      expect(inserted).toEqual([]);
    });

    it('has no move at the farrowing any more', () => {
      expect((service as any).allocateAtBirth).toBeUndefined();
    });
  });

  describe('the capitalised lactation cost is journalled as the birth cost is (2 Dec 2026)', () => {
    beforeEach(() => {
      already(0);
      lotEntry();
    });

    it("posts Dr the lot's account / Cr the sow's asset account for what moved, dated the move, and reports it", async () => {
      gl.animalAssetAccountId.mockResolvedValue('acct-sow');
      gl.postBatchCostEntry.mockResolvedValue({ journal_no: 'JE-000201' });
      const r = await service.allocate(
        farrow,
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(r).toMatchObject({ moved: 60, journal: 'JE-000201' });
      expect(gl.postBatchCostEntry).toHaveBeenCalledTimes(1);
      expect(gl.postBatchCostEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionType: 'BIO_LITTER_BIRTH',
          amount: 60,
          postingDate: '2026-10-26',
          documentNo: 'BATCH-1',
          documentLineId: 'f1',
          creditAccountId: 'acct-sow',
        }),
      );
      expect(gl.postBatchCostEntry.mock.calls[0][0].description).toContain(
        "SOW-1's lactation cost to her litter LOT-1",
      );
      expect(r.note).toContain('Journal JE-000201 posted');
    });

    it("takes her batch's share out of the account the batch's cost went into: its animals' one class account, else the mapping's own", async () => {
      costs({ own: 0, shared: 0 }, { own: 40, shared: 20 });
      gl.animalAssetAccountId.mockResolvedValue('acct-sow');
      rows.set(schema.animalRegister, [
        { animal_id: 'sow-1' },
        { animal_id: 'sow-2' },
      ]);
      gl.animalAssetAccountIds.mockResolvedValue(
        new Map([
          ['sow-1', 'acct-sow'],
          ['sow-2', 'acct-sow'],
        ]),
      );
      await service.allocate(
        farrow,
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(
        gl.postBatchCostEntry.mock.calls.map((c) => [
          c[0].amount,
          c[0].creditAccountId,
          c[0].description.includes("her batch's share"),
        ]),
      ).toEqual([
        [40, 'acct-sow', false],
        [20, 'acct-sow', true],
      ]);

      gl.postBatchCostEntry.mockClear();
      gl.animalAssetAccountIds.mockResolvedValue(
        new Map([
          ['sow-1', 'acct-sow'],
          ['sow-2', 'acct-other'],
        ]),
      );
      await service.allocate(
        farrow,
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(
        gl.postBatchCostEntry.mock.calls.map((c) => [
          c[0].amount,
          c[0].creditAccountId,
        ]),
      ).toEqual([
        [40, 'acct-sow'],
        [20, undefined],
      ]);
    });

    it('still moves the value, with no journal, when no GL mapping for it is set up', async () => {
      gl.postBatchCostEntry.mockRejectedValue(
        new BadRequestException(
          "No GL mapping is set up for the 'BIO_LITTER_BIRTH' transaction type.",
        ),
      );
      const r = await service.allocate(
        farrow,
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(r).toMatchObject({ moved: 60, journal: null });
      expect(inserted[0].map((e: any) => Number(e.cost_amount))).toEqual([
        -60, 60,
      ]);
      expect(r.note).not.toContain('Journal');
    });

    it('lets any other posting failure through, so the move is rolled back with it', async () => {
      gl.postBatchCostEntry.mockRejectedValue(
        new Error('the period is closed'),
      );
      await expect(
        service.allocate(farrow, sow, { asOf: '2026-10-26', divisor: 10 }, 't'),
      ).rejects.toThrow('the period is closed');
    });

    it('posts nothing when nothing more moves (it was all handed over before)', async () => {
      already(60);
      const r = await service.allocate(
        farrow,
        sow,
        { asOf: '2026-10-26', divisor: 10 },
        't',
      );
      expect(r).toMatchObject({ moved: 0, journal: null });
      expect(gl.postBatchCostEntry).not.toHaveBeenCalled();
    });
  });

  describe("a mature sow's expensed feed and overhead go to her litter (Finance, 13 Nov)", () => {
    const plan = (feed: number, oh: number) => ({
      lot: {
        batch_id: 'b-lot',
        batch_no: 'LIT-1',
        company_id: 'co',
        nob_id: 'n',
        lob_id: 'l',
      },
      mapped: true,
      items: [
        {
          kind: {
            cost: 'FEED',
            label: 'feed',
            birth: 'LITTER_BIRTH_EXP_FEED',
            lactation: 'LITTER_COST_EXP_FEED',
          },
          total: feed,
          already: 0,
          toMove: feed,
          expenseAccount: 'acc-feed',
        },
        {
          kind: {
            cost: 'OVERHEAD',
            label: 'overhead',
            birth: 'LITTER_BIRTH_EXP_OH',
            lactation: 'LITTER_COST_EXP_OH',
          },
          total: oh,
          already: 0,
          toMove: oh,
          expenseAccount: 'acc-oh',
        },
      ],
    });
    const lotRows = () => {
      rows.set(schema.batchBioAssetState, [
        { nca_book_value: '100', stage: 'PREMATURE' },
      ]);
      rows.set(schema.bioAssetLedger, [{ item_id: 'item-piglet' }]);
    };

    it('at the weaning: a reclass journal per kind of cost out of the expense it was charged to, and the lot rises by the sum, with no row against the sow', async () => {
      lotRows();
      costs({ own: 0, shared: 0 }, { own: 0, shared: 0 });
      jest
        .spyOn(service as any, 'expensedPlan')
        .mockImplementation(async (kind: any) =>
          kind === 'LACTATION' ? plan(30, 12) : plan(0, 0),
        );
      jest.spyOn(service, 'totalAllocated').mockResolvedValue(42);
      gl.postBatchCostEntry.mockResolvedValue({ journal_no: 'JE-9' });
      const r = await service.allocate(
        farrow,
        sow,
        { asOf: '2026-11-02', divisor: 12 },
        't',
      );
      expect(r.moved).toBe(42);
      expect(Number(r.perPiglet)).toBeCloseTo(3.5, 6); // 42 over 12 piglets
      expect(
        gl.postBatchCostEntry.mock.calls.map((c) => [
          c[0].transactionType,
          c[0].amount,
          c[0].creditAccountId,
        ]),
      ).toEqual([
        ['BIO_LITTER_BIRTH', 30, 'acc-feed'],
        ['BIO_LITTER_BIRTH', 12, 'acc-oh'],
      ]);
      const written = inserted.flat();
      expect(
        written.map((e: any) => [
          e.document_type,
          e.animal_id,
          Number(e.cost_amount),
        ]),
      ).toEqual([
        ['LITTER_COST_EXP_FEED', null, 30],
        ['LITTER_COST_EXP_OH', null, 12],
      ]);
      expect(sets.some((x) => x.nca_book_value === '142.0000')).toBe(true);
      expect(refresh).not.toHaveBeenCalled(); // her own book value and ledger are untouched
      expect(r.note).toMatch(/amortisation is not included/);
    });

    it('adds to what was capitalised: the cost per piglet is everything the lot was given', async () => {
      lotRows();
      already(0);
      jest
        .spyOn(service as any, 'expensedPlan')
        .mockImplementation(async (kind: any) =>
          kind === 'LACTATION' ? plan(30, 0) : plan(0, 0),
        );
      jest.spyOn(service, 'totalAllocated').mockResolvedValue(90); // 60 capitalised + 30 expensed
      gl.postBatchCostEntry.mockResolvedValue({ journal_no: 'JE-9' });
      const r = await service.allocate(
        farrow,
        sow,
        { asOf: '2026-11-02', divisor: 10 },
        't',
      );
      expect(r.moved).toBe(90);
      expect(Number(r.perPiglet)).toBeCloseTo(9, 6);
    });

    it('her expensed pregnancy feed moves at the weaning too, dated the weaning, over the piglets weaned', async () => {
      lotRows();
      costs({ own: 0, shared: 0 }, { own: 0, shared: 0 });
      jest
        .spyOn(service as any, 'expensedPlan')
        .mockImplementation(async (kind: any) =>
          kind === 'BIRTH' ? plan(50, 0) : plan(0, 0),
        );
      jest.spyOn(service, 'totalAllocated').mockResolvedValue(50);
      gl.postBatchCostEntry.mockResolvedValue({ journal_no: 'JE-7' });
      const r = await service.allocate(
        farrow,
        sow,
        { asOf: '2026-11-02', divisor: 10 },
        't',
      );
      expect(r.moved).toBe(50);
      expect(Number(r.perPiglet)).toBeCloseTo(5, 6);
      expect(r.journal).toBe('JE-7');
      expect(
        inserted.flat().map((e: any) => [e.document_type, e.posting_date]),
      ).toEqual([['LITTER_BIRTH_EXP_FEED', '2026-11-02']]);
      expect(gl.postBatchCostEntry.mock.calls[0][0].description).toContain(
        '(mating to farrowing)',
      );
    });

    it('moves nothing and posts nothing when nothing is owed (all moved already, or no GL mapping, or she is not past her start)', async () => {
      lotRows();
      already(0);
      costs({ own: 0, shared: 0 }, { own: 0, shared: 0 });
      const spy = jest
        .spyOn(service as any, 'expensedPlan')
        .mockResolvedValue({ lot: null, items: [], mapped: false });
      const r = await service.allocate(
        farrow,
        sow,
        { asOf: '2026-11-02', divisor: 12 },
        't',
      );
      expect(r.moved).toBe(0);
      spy.mockResolvedValue(plan(0, 0));
      expect(
        (
          await service.allocate(
            farrow,
            sow,
            { asOf: '2026-11-02', divisor: 12 },
            't',
          )
        ).moved,
      ).toBe(0);
      expect(gl.postBatchCostEntry).not.toHaveBeenCalled();
      expect(inserted).toEqual([]);
    });

    describe('what is owed (the plan)', () => {
      const started: any = { ...sow, costing_start_date: '2026-03-01' };
      const win = { from: '2026-09-01', to: '2026-10-04' };
      const call = (s: any, kind: 'BIRTH' | 'LACTATION' = 'BIRTH') =>
        (service as any).expensedPlan(kind, farrow, s, win, 't');

      it('is empty for a sow with no costing start (all her cost is capitalised and the ordinary move carries it)', async () => {
        expect((await call(sow)).items).toEqual([]);
      });

      it('owes nothing without the BIO_LITTER_BIRTH mapping, rather than moving value with no journal', async () => {
        gl.hasMapping.mockResolvedValue(false);
        const r = await call(started);
        expect(r.mapped).toBe(false);
        expect(r.items).toEqual([]);
      });

      it("owes the sow's expensed feed and overhead for the window less what the lot already has, per kind", async () => {
        gl.hasMapping.mockResolvedValue(true);
        gl.mappedAccount.mockResolvedValue('acc-expense');
        rows.set(schema.batchTransaction, [{ total: '30' }]); // expensed in the window, each kind
        rows.set(schema.bioAssetLedger, [{ total: '10' }]); // already on the lot, each kind
        const r = await call(started);
        expect(
          r.items.map((i: any) => [
            i.kind.cost,
            i.total,
            i.already,
            i.toMove,
            i.expenseAccount,
          ]),
        ).toEqual([
          ['FEED', 30, 10, 20, 'acc-expense'],
          ['OVERHEAD', 30, 10, 20, 'acc-expense'],
        ]);
      });

      it('owes nothing for a kind whose expense account is not mapped', async () => {
        gl.hasMapping.mockResolvedValue(true);
        gl.mappedAccount.mockResolvedValue(undefined);
        rows.set(schema.batchTransaction, [{ total: '30' }]);
        rows.set(schema.bioAssetLedger, [{ total: '0' }]);
        expect((await call(started)).items.map((i: any) => i.toMove)).toEqual([
          0, 0,
        ]);
      });

      it('is empty when her costing start is after the window ends (it was all capitalised)', async () => {
        expect(
          (
            await (service as any).expensedPlan(
              'BIRTH',
              farrow,
              { ...sow, costing_start_date: '2026-12-01' },
              win,
              't',
            )
          ).items,
        ).toEqual([]);
      });
    });
  });
});
