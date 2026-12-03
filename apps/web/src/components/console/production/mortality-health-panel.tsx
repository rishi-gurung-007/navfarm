'use client';

import { DateInput } from '@/components/ui/date-input';
import { formatDate } from '@/utils/date-short';
import { NA } from '@/utils/na';
import { useState, useEffect, useMemo, useRef } from 'react';
import {
  HeartPulse,
  Skull,
  ShieldCheck,
  Plus,
  Stethoscope,
} from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Field, ReadField } from '@/components/ui/field';
import { usePagedOptions } from '@/hooks/usePagedOptions';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { EntityLookupField } from '@/modules/master-data/EntityLookupField';
import { Button } from '@/components/ui/button';
import {
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table';
import { StatRow, StatCard } from '@/components/ui/stat-row';
import { api } from '@/services/api-client';
import { getActiveCompanyId } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { ReasonSelect } from '@/components/ui/reason-select';
import { formatQuantity } from '@/lib/utils';

type MortalityRecord = {
  id: string;
  record_date: string;
  batch_id?: string;
  batch_no: string;
  rfid_tag?: string;
  animal_id?: string;
  pen_location: string;
  head_count: number;
  cause_of_death: string;
  post_mortem_notes: string;
  disposal_method: string;
  recorded_by: string;
};

type TreatmentRecord = {
  id: string;
  treatment_date: string;
  rfid_tag: string;
  animal_id?: string;
  batch_no: string;
  diagnosis: string;
  medicine_name: string;
  dosage: string;
  route: string;
  withdrawal_days: number | null;
  status: 'ACTIVE' | 'RECOVERED' | 'UNDER_OBSERVATION';
  veterinarian: string;
};

type VaccinationItem = {
  id: string;
  vaccine_name: string;
  target_disease: string;
  scheduled_date: string;
  target_stage: string;
  coverage_pct: number;
  status: 'COMPLETED' | 'SCHEDULED' | 'OVERDUE';
};

// Clinical detail now lives in batch_mortality_detail / batch_treatment_detail
// and arrives on the transaction as real fields. These parsers remain only for
// rows recorded before those tables existed, where the detail was formatted into
// `remarks` — new entries never take this path.
function parseMortalityRemarks(remarks?: string | null) {
  const text = (remarks || '').trim();
  const pm = text.match(/\[PM:\s*([^\]]*)\]/i)?.[1]?.trim() || '';
  const disposal = text.match(/\[DISPOSAL:\s*([^\]]*)\]/i)?.[1]?.trim() || '';
  const head = text.replace(/\[(PM|DISPOSAL):[^\]]*\]/gi, '').trim();
  const withPen = head.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  return {
    cause: (withPen ? withPen[1] : head) || NA,
    pen: withPen?.[2]?.trim() || '',
    postMortem: pm,
    disposal,
  };
}

function parseTreatmentRemarks(remarks?: string | null) {
  const text = (remarks || '').trim();
  const m = text.match(/^(.*?)\s+—\s+(.*?)\s*\(([^()]*)\)\s*$/);
  if (!m)
    return {
      medicine: '',
      diagnosis: text,
      dosage: '',
      route: '',
      vet: '',
      withdrawalDays: null as number | null,
    };
  const parts = m[3].split(',').map((part) => part.trim());
  const vetPart = parts.find((part) => /^vet:/i.test(part));
  const withdrawalPart = parts.find((part) => /^withdrawal\b/i.test(part));
  const routePart = parts.find(
    (part, i) => i > 0 && !/^(vet:|withdrawal\b)/i.test(part),
  );
  return {
    medicine: m[1].trim(),
    diagnosis: m[2].trim(),
    dosage: parts[0] || '',
    route: routePart || '',
    vet: vetPart ? vetPart.replace(/^vet:\s*/i, '') : '',
    withdrawalDays: withdrawalPart
      ? Number(withdrawalPart.replace(/[^\d.]/g, '')) || null
      : null,
  };
}

// The dialog offers readable route labels; batch_treatment_detail stores the code.
const VALID_ROUTE_CODES = new Set([
  'IM',
  'IV',
  'SUBCUTANEOUS',
  'ORAL',
  'ORAL_IN_FEED',
  'ORAL_IN_WATER',
  'TOPICAL',
  'INTRAMAMMARY',
  'INTRAUTERINE',
]);

const ROUTE_TO_CODE: Record<string, string> = {
  'Intramuscular (IM)': 'IM',
  'Intravenous (IV)': 'IV',
  Subcutaneous: 'SUBCUTANEOUS',
  Oral: 'ORAL',
  'Oral (in feed)': 'ORAL_IN_FEED',
  'Oral (in water)': 'ORAL_IN_WATER',
  Topical: 'TOPICAL',
  Intramammary: 'INTRAMAMMARY',
  Intrauterine: 'INTRAUTERINE',
};

function daysBetween(fromIso: string, toIso: string) {
  const from = new Date(fromIso).getTime();
  const to = new Date(toIso).getTime();
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

export default function MortalityHealthPanel() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<
    'mortality' | 'treatments' | 'vaccines'
  >('mortality');
  const [loading, setLoading] = useState(true);

  // ── Live Data State ──
  const [mortalityList, setMortalityList] = useState<MortalityRecord[]>([]);
  const [treatmentList, setTreatmentList] = useState<TreatmentRecord[]>([]);
  // Was a const empty array with no setter — the Vaccination Protocols tab was
  // hardcoded to show nothing. The plan lives on breed_lifecycle_stages
  // (vaccination_protocol / medication_protocol), keyed by breed and stage.
  const [vaccineList, setVaccineList] = useState<VaccinationItem[]>([]);
  // The summary reads its own first batches; the two batch pickers page the
  // whole list, and a lookup by number sees both.
  const [summaryBatches, setBatches] = useState<{ id: string; no: string }[]>(
    [],
  );
  const pagedBatches = usePagedOptions({
    path: '/batch',
    params: { companyId: getActiveCompanyId() },
    idKey: 'batch_id',
    enabled: !!getActiveCompanyId(),
  });
  const batches = useMemo(() => {
    const seen = new Set(summaryBatches.map((b) => b.id));
    return [
      ...summaryBatches,
      ...pagedBatches.options
        .filter((b) => !seen.has(b.batch_id))
        .map((b) => ({ id: b.batch_id as string, no: b.batch_no as string })),
    ];
  }, [summaryBatches, pagedBatches.options]);
  const pickerBatches = pagedBatches.options.map((b) => ({
    value: b.batch_no as string,
    label: b.batch_no as string,
  }));
  // Denominator for the mortality rate, and the pen hygiene dates behind the
  // biosecurity card — both were fixed strings before.
  const [openingHead, setOpeningHead] = useState(0);
  const [pens, setPens] = useState<{ last_disinfected_date?: string | null }[]>(
    [],
  );

  // ── Animal-scope filters/pickers ──
  const [mortalityAnimalFilter, setMortalityAnimalFilter] = useState('');
  const [treatmentAnimalFilter, setTreatmentAnimalFilter] = useState('');
  const [modalAnimals, setModalAnimals] = useState<
    { animal_id: string; label: string }[]
  >([]);
  const [modalAnimalsLoading, setModalAnimalsLoading] = useState(false);
  const [mortalityAnimalIds, setMortalityAnimalIds] = useState<Set<string>>(
    new Set(),
  );
  // Weight at death (kg) typed for each animal ticked; a costed breeding asset cannot be recorded dead without it (TDD row 10).
  const [deathWeights, setDeathWeights] = useState<Record<string, string>>({});
  const [treatmentAnimalIds, setTreatmentAnimalIds] = useState<Set<string>>(
    new Set(),
  );

  // ── Dialogs ──
  const [mortalityDialogOpen, setMortalityDialogOpen] = useState(false);
  // Deaths post to the batch, so the list is read back from it after a save rather than
  // prepended locally; a failed save stays on screen with its message.
  const [reloadKey, setReloadKey] = useState(0);
  const [mortalityError, setMortalityError] = useState('');
  const [savingMortality, setSavingMortality] = useState(false);
  const [mortalityReasonId, setMortalityReasonId] = useState('');
  const [mortalityReasons, setMortalityReasons] = useState<
    Record<string, unknown>[]
  >([]);
  const [newMortality, setNewMortality] = useState<Partial<MortalityRecord>>({
    record_date: new Date().toISOString().slice(0, 10),
    head_count: 1,
    cause_of_death: 'Respiratory Distress / Pneumonia',
    disposal_method: 'Incineration (Biosecure)',
    batch_no: '',
    pen_location: 'Main Shed / Pen 1',
  });

  const [treatmentDialogOpen, setTreatmentDialogOpen] = useState(false);
  const [newTreatment, setNewTreatment] = useState<Partial<TreatmentRecord>>({
    treatment_date: new Date().toISOString().slice(0, 10),
    batch_no: '',
    status: 'ACTIVE',
  });

  const [healthItems, setHealthItems] = useState<Record<string, unknown>[]>([]);
  const [healthItemsLoading, setHealthItemsLoading] = useState(false);
  const [treatmentItemId, setTreatmentItemId] = useState('');
  const [treatmentQuantity, setTreatmentQuantity] = useState('');
  const [treatmentLot, setTreatmentLot] = useState('');
  const [treatmentError, setTreatmentError] = useState('');
  const [savingTreatment, setSavingTreatment] = useState(false);
  const [uncertainTreatment, setUncertainTreatment] = useState(false);
  const selectedHealthItem = healthItems.find(
    (item) => item.item_id === treatmentItemId,
  );

  useEffect(() => {
    if (!treatmentDialogOpen) return;
    let cancelled = false;
    const load = async () => {
      setHealthItemsLoading(true);
      setTreatmentError('');
      try {
        const companyId = getActiveCompanyId();
        if (!companyId)
          throw new Error('Select a company before recording treatment.');
        const items: Record<string, unknown>[] = [];
        for (const itemType of ['MEDICINE', 'VACCINE']) {
          let offset = 0;
          while (true) {
            const res = await api.get(
              `/item?companyId=${companyId}&itemType=${itemType}&isActive=true&isBlocked=false&limit=100&offset=${offset}`,
            );
            const rows = (res?.data ?? []).filter(
              (it: any) => !it.is_blocked && it.is_active !== false,
            );
            items.push(...rows);
            offset += rows.length;
            if (!rows.length || offset >= Number(res.total ?? rows.length))
              break;
          }
        }
        if (!cancelled) setHealthItems(items);
      } catch (error) {
        if (!cancelled) {
          setHealthItems([]);
          setTreatmentError(
            error instanceof Error
              ? error.message
              : 'Could not load medicines and vaccines.',
          );
        }
      } finally {
        if (!cancelled) setHealthItemsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [treatmentDialogOpen]);

  useEffect(() => {
    const companyId = getActiveCompanyId();
    if (!companyId) {
      setLoading(false);
      return;
    }
    setLoading(true);

    // Vaccination plan for this company's breeds, flattened out of the
    // per-breed/per-stage protocol JSON.
    api
      .get(`/breed-lifecycle-stage?companyId=${companyId}&limit=200`)
      .then(async (res: any) => {
        const rows: any[] = Array.isArray(res)
          ? res
          : (res?.data?.data ?? res?.data ?? []);
        const [breeds, stages, vaccines] = await Promise.all([
          api.get(`/breed?companyId=${companyId}&limit=200`).catch(() => []),
          api.get(`/stage?companyId=${companyId}&limit=200`).catch(() => []),
          api
            .get(`/item?companyId=${companyId}&itemType=VACCINE&limit=500`)
            .catch(() => []),
        ]);
        const vaccineName = new Map<string, string>(
          (Array.isArray(vaccines)
            ? vaccines
            : ((vaccines as any)?.data ?? [])
          ).map((v: any) => [v.item_id, v.item_name || v.item_code]),
        );
        // The protocol row as the lifecycle form saves it (vaccine_item_id, trigger_type, trigger_value, route; 14 Oct),
        // with the older { vaccine, day } shape still read.
        const whenText = (e: any) =>
          e.trigger_type === 'AGE_WEEKS'
            ? `Age ${e.trigger_value} weeks`
            : e.trigger_type === 'WEEKS_PREGNANT'
              ? `${e.trigger_value} weeks pregnant`
              : e.trigger_type === 'PER_CYCLE'
                ? 'Every pregnancy cycle'
                : e.day != null
                  ? `Day ${e.day}`
                  : NA;
        const breedName = new Map<string, string>(
          (Array.isArray(breeds) ? breeds : ((breeds as any)?.data ?? [])).map(
            (b: any) => [b.breed_id, b.breed_name || b.breed_code],
          ),
        );
        const stageName = new Map<string, string>(
          (Array.isArray(stages) ? stages : ((stages as any)?.data ?? [])).map(
            (st: any) => [st.stage_id, st.stage_name || st.stage_code],
          ),
        );
        const items: VaccinationItem[] = [];
        for (const row of rows) {
          const plan = row.vaccination_protocol;
          const entries = Array.isArray(plan) ? plan : [];
          for (const [i, e] of entries.entries()) {
            items.push({
              id: `${row.lifecycle_id}-${i}`,
              vaccine_name:
                vaccineName.get(e.vaccine_item_id) ?? e.vaccine ?? NA,
              target_disease: e.route ?? NA,
              scheduled_date: whenText(e),
              target_stage: `${breedName.get(row.breed_id) ?? NA} · ${stageName.get(row.stage_id) ?? NA}`,
              coverage_pct: 100,
              status: 'SCHEDULED',
            });
          }
        }
        setVaccineList(items);
      })
      .catch(() => setVaccineList([]));

    api
      .get(`/location/occupancy?companyId=${companyId}`)
      .then((res: any) => {
        const list: any[] = Array.isArray(res) ? res : (res?.data ?? []);
        setPens(list);
      })
      .catch(() => setPens([]));

    api
      .get(`/batch?companyId=${companyId}&limit=50`)
      .then(async (res) => {
        const list: any[] = Array.isArray(res) ? res : (res?.data ?? []);
        const bList = list.map((b: any) => ({
          id: b.batch_id,
          no: b.batch_no,
        }));
        setBatches(bList);
        setOpeningHead(
          list.reduce(
            (sum: number, b: any) => sum + Number(b.opening_quantity || 0),
            0,
          ),
        );
        if (bList.length > 0) {
          setNewMortality((prev) => ({ ...prev, batch_no: bList[0].no }));
          setNewTreatment((prev) => ({ ...prev, batch_no: bList[0].no }));
        }

        // Aggregate mortality transactions from all active batches
        const mortalities: MortalityRecord[] = [];
        const treatments: TreatmentRecord[] = [];

        await Promise.all(
          list.slice(0, 10).map(async (b: any) => {
            try {
              const bDetails = await api
                .get(`/batch/${b.batch_id}`)
                .catch(() => null);
              const txs: any[] =
                bDetails?.transactions || bDetails?.data?.transactions || [];
              txs.forEach((t: any) => {
                if (t.transaction_type === 'MORTALITY') {
                  // Structured columns win; the remarks parse only covers rows
                  // written before batch_mortality_detail existed.
                  const legacy = parseMortalityRemarks(t.remarks);
                  mortalities.push({
                    id: t.transaction_id || `m-${Date.now()}`,
                    record_date: t.transaction_date || '',
                    batch_id: b.batch_id,
                    batch_no: b.batch_no,
                    rfid_tag: t.animal_rfid_tag || t.animal_code || undefined,
                    animal_id: t.animal_id || undefined,
                    pen_location: t.pen_location_name || legacy.pen || NA,
                    head_count: Number(t.quantity || 1),
                    cause_of_death: t.cause_of_death || legacy.cause,
                    post_mortem_notes:
                      t.post_mortem_notes || legacy.postMortem || NA,
                    disposal_method: t.disposal_method || legacy.disposal || NA,
                    recorded_by: t.created_by_name || NA,
                  });
                } else if (
                  t.transaction_type === 'CONSUMPTION' &&
                  (t.route != null ||
                    t.withdrawal_days != null ||
                    t.diagnosis != null ||
                    t.veterinarian != null ||
                    t.uom === 'ML' ||
                    t.uom === 'DOSES' ||
                    (t.remarks &&
                      (t.remarks.toLowerCase().includes('vaccine') ||
                        t.remarks.toLowerCase().includes('pcv2') ||
                        t.remarks.toLowerCase().includes('dewormer') ||
                        t.remarks.toLowerCase().includes('iron') ||
                        t.remarks.toLowerCase().includes('antibiotic') ||
                        t.remarks.toLowerCase().includes('dextran') ||
                        t.remarks.toLowerCase().includes('ivermectin'))))
                ) {
                  const legacy = parseTreatmentRemarks(t.remarks);
                  const withdrawalDays =
                    t.withdrawal_days ?? legacy.withdrawalDays;
                  const today = new Date().toISOString().slice(0, 10);
                  const elapsed = t.transaction_date
                    ? daysBetween(t.transaction_date, today)
                    : null;
                  // A case is only "active" while the recorded withdrawal period
                  // is still running — it used to be hardcoded ACTIVE forever.
                  const stillWithdrawing =
                    withdrawalDays != null &&
                    elapsed != null &&
                    elapsed < withdrawalDays;
                  treatments.push({
                    id: t.transaction_id || `t-${Date.now()}`,
                    treatment_date: t.transaction_date || '',
                    rfid_tag:
                      t.animal_rfid_tag || t.animal_code || 'Batch Herd Cohort',
                    animal_id: t.animal_id || undefined,
                    batch_no: b.batch_no,
                    diagnosis:
                      t.diagnosis || legacy.diagnosis || t.remarks || NA,
                    medicine_name:
                      t.item_name || t.item_code || legacy.medicine || NA,
                    dosage:
                      legacy.dosage ||
                      (t.item_name && t.remarks?.startsWith(`${t.item_name} — `)
                        ? t.remarks.slice(`${t.item_name} — `.length)
                        : `${formatQuantity(t.quantity, t.uom)} ${t.uom || ''}`.trim()),
                    route: t.route || legacy.route || NA,
                    withdrawal_days: withdrawalDays ?? null,
                    status:
                      withdrawalDays == null
                        ? 'UNDER_OBSERVATION'
                        : stillWithdrawing
                          ? 'ACTIVE'
                          : 'RECOVERED',
                    veterinarian: t.veterinarian || legacy.vet || NA,
                  });
                }
              });
            } catch {}
          }),
        );

        setMortalityList(mortalities);
        setTreatmentList(treatments);
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
      });
  }, [reloadKey]);

  useEffect(() => {
    if (!mortalityDialogOpen) return;
    const companyId = getActiveCompanyId();
    if (!companyId) return;
    api
      .get(`/reason?companyId=${companyId}&isActive=true&limit=100`)
      .then((r: any) =>
        setMortalityReasons(Array.isArray(r) ? r : (r?.data ?? [])),
      )
      .catch(() => setMortalityReasons([]));
  }, [mortalityDialogOpen]);

  const animalLoadSequence = useRef(0);
  const loadModalAnimals = async (batchNo: string) => {
    const sequence = ++animalLoadSequence.current;
    setModalAnimals([]);
    const companyId = getActiveCompanyId();
    const batchObj = batches.find((b) => b.no === batchNo);
    if (!companyId || !batchObj) {
      setModalAnimals([]);
      return;
    }
    setModalAnimalsLoading(true);
    try {
      const res = await api.get(
        `/animal?companyId=${companyId}&currentBatchId=${batchObj.id}&limit=500`,
      );
      const list: any[] = Array.isArray(res) ? res : (res?.data ?? []);
      if (sequence === animalLoadSequence.current)
        setModalAnimals(
          list.map((a) => ({
            animal_id: a.animal_id,
            label: a.rfid_tag || a.animal_code,
          })),
        );
    } catch {
      if (sequence === animalLoadSequence.current) setModalAnimals([]);
    } finally {
      if (sequence === animalLoadSequence.current)
        setModalAnimalsLoading(false);
    }
  };

  const toggleMortalityAnimal = (animalId: string) => {
    setMortalityAnimalIds((prev) => {
      const next = new Set(prev);
      if (next.has(animalId)) next.delete(animalId);
      else next.add(animalId);
      return next;
    });
  };

  const toggleTreatmentAnimal = (animalId: string) => {
    setTreatmentAnimalIds((prev) => {
      const next = new Set(prev);
      if (next.has(animalId)) next.delete(animalId);
      else next.add(animalId);
      return next;
    });
  };

  const handleSaveMortality = async () => {
    if (!newMortality.cause_of_death || savingMortality) return;
    const batchObj =
      batches.find((b) => b.no === newMortality.batch_no) || batches[0];
    if (!batchObj) {
      setMortalityError('Choose a batch first.');
      return;
    }
    const selectedAnimals = Array.from(mortalityAnimalIds);
    // When specific animals are selected, they ARE the mortality count (one
    // dead animal per row) — the manually entered head_count is only used
    // for a whole-batch (unattributed) entry.
    const qty =
      selectedAnimals.length > 0
        ? selectedAnimals.length
        : Number(newMortality.head_count) || 1;
    const penNote = newMortality.pen_location?.trim();

    setSavingMortality(true);
    setMortalityError('');
    try {
      // One request: every animal is recorded dead, or none is (the batch rejects a
      // death for an animal that is not live in it, or a head count on a batch that
      // tracks registered animals).
      await api.post(`/batch/${batchObj.id}/mortality`, {
        transaction_date:
          newMortality.record_date || new Date().toISOString().slice(0, 10),
        ...(selectedAnimals.length > 0
          ? {
              animal_ids: selectedAnimals,
              animal_weights: selectedAnimals
                .filter((id) => Number(deathWeights[id]) > 0)
                .map((id) => ({
                  animal_id: id,
                  weight_kg: Number(deathWeights[id]),
                })),
            }
          : { quantity: qty }),
        remarks: penNote ? `Recorded in ${penNote}` : undefined,
        // Cause, findings and disposal go to batch_mortality_detail as real fields;
        // `remarks` stays a plain note.
        mortality_detail: {
          cause_of_death: newMortality.cause_of_death?.trim() || undefined,
          post_mortem_notes:
            newMortality.post_mortem_notes?.trim() || undefined,
          disposal_method: newMortality.disposal_method?.trim() || undefined,
          reason_id: mortalityReasonId || undefined,
        },
      });
    } catch (err) {
      setMortalityError(
        err instanceof Error ? err.message : 'Mortality could not be recorded.',
      );
      setSavingMortality(false);
      return;
    }
    setSavingMortality(false);
    setMortalityAnimalIds(new Set());
    setDeathWeights({});
    setMortalityReasonId('');
    setMortalityDialogOpen(false);
    // Read the recorded deaths back from the batch instead of showing a local copy.
    setReloadKey((k) => k + 1);
  };

  const handleSaveTreatment = async () => {
    if (savingTreatment || uncertainTreatment) return;
    setTreatmentError('');
    const selectedAnimals = Array.from(treatmentAnimalIds);
    const batchObj = batches.find((b) => b.no === newTreatment.batch_no);
    const quantity = Number(treatmentQuantity);
    if (
      !batchObj ||
      !selectedAnimals.length ||
      !selectedHealthItem ||
      !selectedHealthItem.uom_primary ||
      !newTreatment.treatment_date ||
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      setTreatmentError(
        'Select a batch, animals, medicine or vaccine, treatment date and a positive stock quantity per animal.',
      );
      return;
    }
    const route = newTreatment.route || '';
    const treatmentDetail = {
      diagnosis: newTreatment.diagnosis?.trim() || undefined,
      route:
        ROUTE_TO_CODE[route] ??
        (VALID_ROUTE_CODES.has(route) ? route : undefined),
      withdrawal_days: newTreatment.withdrawal_days,
      veterinarian: newTreatment.veterinarian?.trim() || undefined,
    };
    setSavingTreatment(true);
    let saved = 0;
    try {
      for (const animalId of selectedAnimals) {
        const result = await api.post(`/batch/${batchObj.id}/transaction`, {
          transaction_date: newTreatment.treatment_date,
          transaction_type: 'CONSUMPTION',
          item_id: treatmentItemId,
          quantity,
          uom: selectedHealthItem.uom_primary,
          lot_no: treatmentLot.trim() || undefined,
          remarks: [selectedHealthItem.item_name, newTreatment.dosage?.trim()]
            .filter(Boolean)
            .join(' — '),
          treatment_detail: treatmentDetail,
          animal_id: animalId,
        });
        const transactionId =
          result?.posting_transaction_id ??
          result?.data?.posting_transaction_id;
        if (!transactionId) {
          setUncertainTreatment(true);
          throw new Error(
            'The server did not return a posting reference. Reload and check the register before retrying.',
          );
        }
        saved++;
        setTreatmentAnimalIds((current) => {
          const remaining = new Set(current);
          remaining.delete(animalId);
          return remaining;
        });
        setTreatmentList((current) => [
          {
            id: transactionId,
            treatment_date: newTreatment.treatment_date!,
            rfid_tag:
              modalAnimals.find((animal) => animal.animal_id === animalId)
                ?.label || animalId,
            animal_id: animalId,
            batch_no: batchObj.no,
            diagnosis: treatmentDetail.diagnosis || NA,
            medicine_name: String(selectedHealthItem.item_name),
            dosage:
              newTreatment.dosage?.trim() ||
              `${quantity} ${selectedHealthItem.uom_primary}`,
            route: treatmentDetail.route || NA,
            withdrawal_days: newTreatment.withdrawal_days ?? null,
            status:
              newTreatment.withdrawal_days == null
                ? 'UNDER_OBSERVATION'
                : 'ACTIVE',
            veterinarian: treatmentDetail.veterinarian || NA,
          },
          ...current,
        ]);
      }
      setTreatmentDialogOpen(false);
    } catch (error) {
      setTreatmentError(
        `${saved ? `${saved} animal treatment(s) saved; only remaining animals are selected. ` : ''}${error instanceof Error ? error.message : 'Treatment could not be saved.'}`,
      );
    } finally {
      setSavingTreatment(false);
    }
  };

  const totalMortalityHeads = mortalityList.reduce(
    (acc, m) => acc + m.head_count,
    0,
  );
  const activeTreatmentsCount = treatmentList.filter(
    (t) => t.status === 'ACTIVE',
  ).length;

  // Every figure below used to be a constant in the markup.
  const MORTALITY_STANDARD_PCT = 2;
  const mortalityPct =
    openingHead > 0 ? (totalMortalityHeads / openingHead) * 100 : 0;
  const mortalityWithinStandard = mortalityPct <= MORTALITY_STANDARD_PCT;
  const protocolStepCount = vaccineList.length;
  const BIOSECURITY_WINDOW_DAYS = 30;
  const todayIso = new Date().toISOString().slice(0, 10);
  const pensDisinfected = pens.filter((pen) => {
    if (!pen.last_disinfected_date) return false;
    const age = daysBetween(pen.last_disinfected_date, todayIso);
    return age != null && age <= BIOSECURITY_WINDOW_DAYS;
  }).length;
  const biosecurityPct =
    pens.length > 0 ? Math.round((pensDisinfected / pens.length) * 100) : 0;

  const mortalityAnimalOptions = Array.from(
    new Map(
      mortalityList
        .filter((m) => m.animal_id)
        .map((m) => [
          m.animal_id as string,
          m.rfid_tag || (m.animal_id as string),
        ]),
    ).entries(),
  );
  const treatmentAnimalOptions = Array.from(
    new Map(
      treatmentList
        .filter((t) => t.animal_id)
        .map((t) => [t.animal_id as string, t.rfid_tag]),
    ).entries(),
  );
  const filteredMortalityList = mortalityAnimalFilter
    ? mortalityList.filter((m) => m.animal_id === mortalityAnimalFilter)
    : mortalityList;
  const filteredTreatmentList = treatmentAnimalFilter
    ? treatmentList.filter((t) => t.animal_id === treatmentAnimalFilter)
    : treatmentList;

  if (loading) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
        <p className="text-sm font-medium text-[var(--text-muted)]">
          {t('mhLoadingRegisters')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-[var(--text-primary)]">
      {/* ── Top Header and Summary Metrics ── */}
      <StatRow>
        <StatCard
          icon={Skull}
          label={t('mhCumulativeMortality')}
          value={totalMortalityHeads}
          unit={t('mhHeadPercent', { pct: mortalityPct.toFixed(2) })}
          sub={
            <span
              className={
                mortalityWithinStandard ? 'text-(--success)' : 'text-(--danger)'
              }
            >
              {mortalityWithinStandard
                ? t('mhBelowStandardThreshold', {
                    std: MORTALITY_STANDARD_PCT.toFixed(1),
                  })
                : t('mhAboveStandardThreshold', {
                    std: MORTALITY_STANDARD_PCT.toFixed(1),
                  })}
            </span>
          }
        />
        <StatCard
          icon={HeartPulse}
          label={t('mhActiveClinicalCases')}
          value={activeTreatmentsCount}
          unit={t('mhInIsolation')}
          sub={t('mhUnderActiveVeterinaryWithdrawal')}
        />
        <StatCard
          icon={ShieldCheck}
          label={t('mhVaccinationProtocols')}
          value={protocolStepCount}
          sub={t('mhProtocolStepsConfigured', { count: protocolStepCount })}
        />
        <StatCard
          icon={Stethoscope}
          label={t('mhBiosecurityStandard')}
          value={`${biosecurityPct}%`}
          sub={t('mhPensDisinfectedRecently', {
            done: pensDisinfected,
            total: pens.length,
            days: BIOSECURITY_WINDOW_DAYS,
          })}
        />
      </StatRow>

      {/* ── Sub-Navigation & Actions ── */}
      <div
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-1"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-1 text-xs font-semibold overflow-x-auto">
          <button
            onClick={() => setActiveTab('mortality')}
            className={`nf-press flex items-center gap-1.5 px-3.5 py-2.5 border-b-2 font-medium transition-colors whitespace-nowrap ${
              activeTab === 'mortality'
                ? 'border-[var(--accent)] text-[var(--accent)] font-semibold'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Skull className="h-3.5 w-3.5" />
            <span>{t('mhMortalityPostMortemRegister')}</span>
          </button>
          <button
            onClick={() => setActiveTab('treatments')}
            className={`nf-press flex items-center gap-1.5 px-3.5 py-2.5 border-b-2 font-medium transition-colors whitespace-nowrap ${
              activeTab === 'treatments'
                ? 'border-[var(--accent)] text-[var(--accent)] font-semibold'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Stethoscope className="h-3.5 w-3.5" />
            <span>{t('mhVeterinaryTreatmentsCare')}</span>
          </button>
          <button
            onClick={() => setActiveTab('vaccines')}
            className={`nf-press flex items-center gap-1.5 px-3.5 py-2.5 border-b-2 font-medium transition-colors whitespace-nowrap ${
              activeTab === 'vaccines'
                ? 'border-[var(--accent)] text-[var(--accent)] font-semibold'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{t('mhVaccinationProtocols')}</span>
          </button>
        </div>

        <div className="pb-1">
          {activeTab === 'mortality' && (
            <button
              onClick={() => {
                setMortalityAnimalIds(new Set());
                setMortalityError('');
                loadModalAnimals(newMortality.batch_no || batches[0]?.no || '');
                setMortalityDialogOpen(true);
              }}
              className="nf-press flex items-center gap-1.5 rounded-[var(--radius-sm)] px-3.5 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Plus className="h-4 w-4" /> {t('mhLogMortalityRecord')}
            </button>
          )}
          {activeTab === 'treatments' && (
            <button
              onClick={() => {
                setTreatmentAnimalIds(new Set());
                loadModalAnimals(newTreatment.batch_no || batches[0]?.no || '');
                setTreatmentDialogOpen(true);
              }}
              className="nf-press flex items-center gap-1.5 rounded-[var(--radius-sm)] px-3.5 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Plus className="h-4 w-4" /> {t('mhRecordTreatment')}
            </button>
          )}
        </div>
      </div>

      {/* ── TAB 1: MORTALITY REGISTER ── */}
      {activeTab === 'mortality' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>{t('mhHistoricalPostMortemLog')}</span>
            <div className="flex items-center gap-3">
              {mortalityAnimalOptions.length > 0 && (
                <SearchableSelect
                  id="mortality-animal-filter"
                  value={mortalityAnimalFilter}
                  onChange={(val) => setMortalityAnimalFilter(String(val))}
                  options={[
                    { value: '', label: t('bulkScopeWholeBatch') },
                    ...mortalityAnimalOptions.map(([id, label]) => ({
                      value: id,
                      label,
                    })),
                  ]}
                  columnHeaders={false}
                  triggerClassName="nf-input-sm min-w-[12rem] h-9"
                />
              )}
              <span>
                {t('mhTotalDeathsLogged', {
                  count: filteredMortalityList.length,
                })}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs border-collapse">
              <TableHeader>
                <TableRow className="border-b border-[var(--border)] bg-[var(--surface-raised)]">
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhDate')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhBatchPen')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhEarTagId')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold text-center">
                    {t('mhHeadCount')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhCauseOfDeath')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhPostMortemFindings')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhDisposalMethod')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhRecordedBy')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredMortalityList.map((m) => (
                  <TableRow
                    key={m.id}
                    className="border-b border-[var(--border)] hover:bg-[var(--surface-raised)] transition-colors"
                  >
                    <TableCell className="py-2.5 px-3 font-mono">
                      {formatDate(m.record_date)}
                    </TableCell>
                    <TableCell className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">
                      {m.batch_no}
                      <span className="block text-[10px] font-normal text-[var(--text-secondary)]">
                        {m.pen_location}
                      </span>
                    </TableCell>
                    <TableCell className="py-2.5 px-3 font-mono">
                      {m.rfid_tag || NA}
                    </TableCell>
                    <TableCell className="py-2.5 px-3 text-center font-bold text-[var(--danger)]">
                      {m.head_count}
                    </TableCell>
                    <TableCell className="py-2.5 px-3 font-medium text-[var(--text-primary)]">
                      {m.cause_of_death}
                    </TableCell>
                    <TableCell
                      className="py-2.5 px-3 text-[var(--text-secondary)] max-w-xs truncate"
                      title={m.post_mortem_notes}
                    >
                      {m.post_mortem_notes}
                    </TableCell>
                    <TableCell className="py-2.5 px-3">
                      <span
                        className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] px-2 py-0.5 text-[10px] font-semibold border"
                        style={{
                          backgroundColor: 'var(--success-muted)',
                          color: 'var(--success)',
                          borderColor: 'rgba(47, 125, 91, 0.2)',
                        }}
                      >
                        {m.disposal_method}
                      </span>
                    </TableCell>
                    <TableCell className="py-2.5 px-3 text-[var(--text-secondary)]">
                      {m.recorded_by}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 2: VETERINARY TREATMENTS ── */}
      {activeTab === 'treatments' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>{t('mhPrescriptionVeterinaryInterventionsLog')}</span>
            <div className="flex items-center gap-3">
              {treatmentAnimalOptions.length > 0 && (
                <SearchableSelect
                  id="treatment-animal-filter"
                  value={treatmentAnimalFilter}
                  onChange={(val) => setTreatmentAnimalFilter(String(val))}
                  options={[
                    { value: '', label: t('bulkScopeWholeBatch') },
                    ...treatmentAnimalOptions.map(([id, label]) => ({
                      value: id,
                      label,
                    })),
                  ]}
                  columnHeaders={false}
                  triggerClassName="nf-input-sm min-w-[12rem] h-9"
                />
              )}
              <span>
                {t('mhActiveCases', { count: activeTreatmentsCount })}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs border-collapse">
              <TableHeader>
                <TableRow className="border-b border-[var(--border)] bg-[var(--surface-raised)]">
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhTreatmentDate')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhEarTag')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhDiagnosis')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhPrescriptionDose')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhRoute')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold text-center">
                    {t('mhWithdrawalDays')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhStatus')}
                  </TableHead>
                  <TableHead className="py-2.5 px-3 font-semibold">
                    {t('mhAttendingVet')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTreatmentList.map((tr) => (
                  <TableRow
                    key={tr.id}
                    className="border-b border-[var(--border)] hover:bg-[var(--surface-raised)] transition-colors"
                  >
                    <TableCell className="py-2.5 px-3 font-mono">
                      {formatDate(tr.treatment_date)}
                    </TableCell>
                    <TableCell className="py-2.5 px-3 font-mono font-bold text-[var(--accent)]">
                      {tr.rfid_tag}
                    </TableCell>
                    <TableCell className="py-2.5 px-3 font-medium text-[var(--text-primary)]">
                      {tr.diagnosis}
                    </TableCell>
                    <TableCell className="py-2.5 px-3">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {tr.medicine_name}
                      </span>
                      <span className="block text-[10px] text-[var(--text-secondary)]">
                        {tr.dosage}
                      </span>
                    </TableCell>
                    <TableCell className="py-2.5 px-3 text-[var(--text-secondary)]">
                      {tr.route}
                    </TableCell>
                    <TableCell
                      className="py-2.5 px-3 text-center font-semibold"
                      style={{ color: 'var(--warning)' }}
                    >
                      {tr.withdrawal_days == null
                        ? 'Not recorded'
                        : t('mhDaysValue', { count: tr.withdrawal_days })}
                    </TableCell>
                    <TableCell className="py-2.5 px-3">
                      <span
                        className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] px-2 py-0.5 text-[10px] font-semibold border"
                        style={{
                          backgroundColor:
                            tr.status === 'ACTIVE'
                              ? 'var(--warning-muted)'
                              : 'var(--success-muted)',
                          color:
                            tr.status === 'ACTIVE'
                              ? 'var(--warning)'
                              : 'var(--success)',
                          borderColor:
                            tr.status === 'ACTIVE'
                              ? 'rgba(183, 121, 31, 0.2)'
                              : 'rgba(47, 125, 91, 0.2)',
                        }}
                      >
                        {tr.status === 'UNDER_OBSERVATION'
                          ? 'Withdrawal not recorded'
                          : tr.status === 'ACTIVE'
                            ? t('mhUnderTreatment')
                            : t('mhRecovered')}
                      </span>
                    </TableCell>
                    <TableCell className="py-2.5 px-3 text-[var(--text-secondary)]">
                      {tr.veterinarian}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 3: VACCINATIONS ── */}
      {activeTab === 'vaccines' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>{t('mhHerdImmunizationDewormingSchedule')}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {vaccineList.map((v) => (
              <div
                key={v.id}
                className="rounded-[var(--radius-md)] border p-4 bg-[var(--surface)] space-y-2.5"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-[var(--text-primary)]">
                    {v.vaccine_name}
                  </span>
                  <span
                    className="text-[10px] font-bold px-2 py-0.5 rounded-[var(--radius-pill)] border"
                    style={{
                      backgroundColor:
                        v.status === 'COMPLETED'
                          ? 'var(--success-muted)'
                          : 'var(--accent-muted)',
                      color:
                        v.status === 'COMPLETED'
                          ? 'var(--success)'
                          : 'var(--accent)',
                      borderColor:
                        v.status === 'COMPLETED'
                          ? 'rgba(47, 125, 91, 0.2)'
                          : 'rgba(194, 67, 50, 0.2)',
                    }}
                  >
                    {v.status}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  {t('mhTargetLabel', { target: v.target_disease })}
                </p>
                <div className="text-xs space-y-1">
                  <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                    <span>{t('mhTargetStage')}</span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {v.target_stage}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                    <span>{t('mhDueDate')}</span>
                    <span className="font-mono text-[var(--text-primary)]">
                      {formatDate(v.scheduled_date)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                    <span>{t('mhHerdCoverage')}</span>
                    <span className="font-bold text-[var(--accent)]">
                      {v.coverage_pct}%
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── MODAL: LOG MORTALITY ── */}
      <Dialog
        open={mortalityDialogOpen}
        onClose={() => setMortalityDialogOpen(false)}
        title={t('mhLogMortalityPostMortemEvent')}
        footer={
          <Button
            onClick={handleSaveMortality}
            disabled={savingMortality}
            className="nf-btn-primary"
          >
            {t('mhSaveMortalityEntry')}
          </Button>
        }
      >
        <div className="space-y-4 text-xs pt-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">
                {t('mhDateOfDeath')}
              </label>
              <DateInput
                value={newMortality.record_date}
                onChange={(e) =>
                  setNewMortality({
                    ...newMortality,
                    record_date: e.target.value,
                  })
                }
                className="nf-input w-full"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">
                {t('mhHeadCount')}
              </label>
              <input
                type="number"
                min="1"
                value={newMortality.head_count}
                onChange={(e) =>
                  setNewMortality({
                    ...newMortality,
                    head_count: Number(e.target.value),
                  })
                }
                className="nf-input w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">
                {t('mhBatchBarnLocation')}
              </label>
              <input
                type="text"
                value={newMortality.pen_location}
                onChange={(e) =>
                  setNewMortality({
                    ...newMortality,
                    pen_location: e.target.value,
                  })
                }
                placeholder={t('mhGestationBarn1Placeholder')}
                className="nf-input w-full"
              />
            </div>
            <div>
              <label
                className="font-semibold block mb-1"
                htmlFor="mortality-batch"
              >
                {t('mhBatchPen')}
              </label>
              <SearchableSelect
                id="mortality-batch"
                value={newMortality.batch_no}
                onChange={(val) => {
                  const bNo = String(val);
                  setNewMortality({ ...newMortality, batch_no: bNo });
                  setMortalityAnimalIds(new Set());
                  loadModalAnimals(bNo);
                }}
                options={pickerBatches}
                columnHeaders={false}
                remote={pagedBatches}
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">
              {t('mhEarTagIdOptional')}
            </label>
            {modalAnimalsLoading ? (
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {t('bulkScopeLoading')}
              </p>
            ) : modalAnimals.length === 0 ? (
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {t('bulkScopeNoAnimals')}
              </p>
            ) : (
              <div
                className="max-h-40 overflow-y-auto rounded-[var(--radius-sm)] border"
                style={{ borderColor: 'var(--border)' }}
              >
                {modalAnimals.map((a) => (
                  <label
                    key={a.animal_id}
                    className="flex cursor-pointer items-center gap-2 border-b px-3 py-1.5 last:border-b-0"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <input
                      type="checkbox"
                      checked={mortalityAnimalIds.has(a.animal_id)}
                      onChange={() => toggleMortalityAnimal(a.animal_id)}
                      className="h-3.5 w-3.5 rounded-[var(--radius-xs)] accent-(--accent)"
                    />
                    <span
                      className="font-mono font-semibold"
                      style={{ color: 'var(--accent)' }}
                    >
                      {a.label}
                    </span>
                    {mortalityAnimalIds.has(a.animal_id) && (
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        inputMode="decimal"
                        aria-label={`${t('mhWeightAtDeath')} ${a.label}`}
                        placeholder={t('mhWeightAtDeath')}
                        value={deathWeights[a.animal_id] ?? ''}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          setDeathWeights((w) => ({
                            ...w,
                            [a.animal_id]: e.target.value,
                          }))
                        }
                        className="nf-input ml-auto h-7 w-32 text-[12px]"
                      />
                    )}
                  </label>
                ))}
              </div>
            )}
          </div>

          {mortalityError && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border px-3 py-2"
              style={{ borderColor: '#dc2626', color: '#dc2626' }}
            >
              {mortalityError}
            </div>
          )}

          <div>
            <label
              className="font-semibold block mb-1"
              htmlFor="mortality-reason"
            >
              {t('anpDisposalReason')}
            </label>
            <ReasonSelect
              id="mortality-reason"
              ariaLabel={t('anpDisposalReason')}
              value={mortalityReasonId}
              valueFormat="id"
              onChange={(val) => setMortalityReasonId(val)}
              onClear={() => setMortalityReasonId('')}
              category="MORTALITY"
              placeholder={t('anpDisposalReasonNone') || 'Select reason…'}
              reasons={mortalityReasons as any}
            />
          </div>

          <div>
            <label
              className="font-semibold block mb-1"
              htmlFor="mortality-cause"
            >
              {t('mhPrimaryCauseOfDeath')}
            </label>
            <SearchableSelect
              id="mortality-cause"
              value={newMortality.cause_of_death}
              onChange={(val) =>
                setNewMortality({
                  ...newMortality,
                  cause_of_death: String(val),
                })
              }
              options={[
                {
                  value: 'Respiratory Distress / Pneumonia',
                  label: t('mhCauseRespiratoryDistress'),
                },
                {
                  value: 'Overlay / Crushing',
                  label: t('mhCauseOverlayCrushing'),
                },
                {
                  value: 'Gastric Ulcer / Hemorrhage',
                  label: t('mhCauseGastricUlcer'),
                },
                {
                  value: 'Colibacillosis / Enteritis',
                  label: t('mhCauseColibacillosis'),
                },
                {
                  value: 'Uterine / Rectal Prolapse',
                  label: t('mhCauseUterineProlapse'),
                },
                {
                  value: 'Sudden Heart Failure / Stress',
                  label: t('mhCauseSuddenHeartFailure'),
                },
                {
                  value: 'Other Non-Infectious',
                  label: t('mhCauseOtherNonInfectious'),
                },
              ]}
              columnHeaders={false}
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">
              {t('mhPostMortemExaminationNotes')}
            </label>
            <textarea
              rows={2}
              value={newMortality.post_mortem_notes}
              onChange={(e) =>
                setNewMortality({
                  ...newMortality,
                  post_mortem_notes: e.target.value,
                })
              }
              placeholder={t('mhPostMortemNotesPlaceholder')}
              className="nf-input w-full"
            />
          </div>

          <div>
            <label
              className="font-semibold block mb-1"
              htmlFor="mortality-disposal-method"
            >
              {t('mhBiosecureDisposalMethod')}
            </label>
            <SearchableSelect
              id="mortality-disposal-method"
              value={newMortality.disposal_method}
              onChange={(val) =>
                setNewMortality({
                  ...newMortality,
                  disposal_method: String(val),
                })
              }
              options={[
                {
                  value: 'Incineration (Biosecure)',
                  label: t('mhDisposalIncineration'),
                },
                {
                  value: 'Deep Burial with Lime',
                  label: t('mhDisposalDeepBurial'),
                },
                {
                  value: 'Certified Carcass Rendering',
                  label: t('mhDisposalCertifiedRendering'),
                },
              ]}
              columnHeaders={false}
            />
          </div>
        </div>
      </Dialog>

      {/* ── MODAL: RECORD TREATMENT ── */}
      <Dialog
        open={treatmentDialogOpen}
        onClose={() => {
          if (!savingTreatment) setTreatmentDialogOpen(false);
        }}
        title={t('mhRecordVeterinaryTreatment')}
        footer={
          <Button
            onClick={handleSaveTreatment}
            disabled={
              savingTreatment || healthItemsLoading || uncertainTreatment
            }
            className="nf-btn-primary"
          >
            {t('mhSaveTreatmentRecord')}
          </Button>
        }
      >
        <fieldset
          disabled={savingTreatment}
          className="grid gap-8 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]"
        >
          <section className="min-w-0 space-y-5" aria-label="Treatment context">
            <h3 className="text-sm font-semibold">Treatment context</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-1">
              <Field
                label={t('mhTreatmentDate')}
                htmlFor="treatment-date"
                required
              >
                <DateInput
                  id="treatment-date"
                  value={newTreatment.treatment_date}
                  onChange={(e) =>
                    setNewTreatment({
                      ...newTreatment,
                      treatment_date: e.target.value,
                    })
                  }
                  className="nf-input w-full"
                />
              </Field>
              <Field label={t('mhBatchPen')} htmlFor="treatment-batch" required>
                <SearchableSelect
                  id="treatment-batch"
                  value={newTreatment.batch_no}
                  onChange={(val) => {
                    const bNo = String(val);
                    setNewTreatment({ ...newTreatment, batch_no: bNo });
                    setTreatmentAnimalIds(new Set());
                    loadModalAnimals(bNo);
                  }}
                  options={pickerBatches}
                  columnHeaders={false}
                  remote={pagedBatches}
                />
              </Field>
            </div>

            <div>
              <label className="font-semibold block mb-1">
                {t('mhAnimalEarTagId')}
              </label>
              {modalAnimalsLoading ? (
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  {t('bulkScopeLoading')}
                </p>
              ) : modalAnimals.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  {t('bulkScopeNoAnimals')}
                </p>
              ) : (
                <div
                  className="max-h-72 overflow-y-auto overscroll-contain rounded-[var(--radius-sm)] border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  {modalAnimals.map((a) => (
                    <label
                      key={a.animal_id}
                      className="flex cursor-pointer items-center min-h-11 gap-3 border-b px-3 py-2 last:border-b-0"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <input
                        type="checkbox"
                        checked={treatmentAnimalIds.has(a.animal_id)}
                        onChange={() => toggleTreatmentAnimal(a.animal_id)}
                        className="h-4 w-4 rounded-[var(--radius-xs)] accent-(--accent)"
                      />
                      <span
                        className="font-mono font-semibold"
                        style={{ color: 'var(--accent)' }}
                      >
                        {a.label}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </section>
          <section
            className="min-w-0 space-y-5"
            aria-label="Prescription and stock"
          >
            <h3 className="text-sm font-semibold">Prescription and stock</h3>
            <Field
              label={t('mhClinicalDiagnosis')}
              htmlFor="treatment-diagnosis"
            >
              <input
                id="treatment-diagnosis"
                value={newTreatment.diagnosis ?? ''}
                onChange={(e) =>
                  setNewTreatment({
                    ...newTreatment,
                    diagnosis: e.target.value,
                  })
                }
                className="nf-input w-full"
              />
            </Field>
            <Field
              label={t('mhMedicineVaccineAdministered')}
              htmlFor="treatment-item"
              required
            >
              <EntityLookupField
                id="treatment-item"
                label={t('mhMedicineVaccineAdministered')}
                options={healthItems}
                value={treatmentItemId}
                valueKey="item_id"
                labelKeys={['item_code', 'item_name']}
                onChange={(value) => setTreatmentItemId(String(value))}
                loading={healthItemsLoading}
                placeholder="Select medicine or vaccine"
              />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Stock quantity per animal"
                htmlFor="treatment-quantity"
                required
                tooltip="Enter stock issued for each selected animal, in the item's stock unit."
              >
                <input
                  id="treatment-quantity"
                  type="number"
                  min="0"
                  step="any"
                  value={treatmentQuantity}
                  onChange={(e) => setTreatmentQuantity(e.target.value)}
                  className="nf-input w-full"
                />
              </Field>
              <ReadField
                label="Stock unit"
                value={selectedHealthItem?.uom_primary as string | undefined}
              />
              <Field
                label="Lot number"
                htmlFor="treatment-lot"
                tooltip="Leave blank to use the oldest available stock."
              >
                <input
                  id="treatment-lot"
                  value={treatmentLot}
                  onChange={(e) => setTreatmentLot(e.target.value)}
                  className="nf-input w-full"
                />
              </Field>
              <Field label="Dosage notes" htmlFor="treatment-dosage">
                <input
                  id="treatment-dosage"
                  value={newTreatment.dosage ?? ''}
                  onChange={(e) =>
                    setNewTreatment({ ...newTreatment, dosage: e.target.value })
                  }
                  className="nf-input w-full"
                />
              </Field>
              <Field label="Route" htmlFor="treatment-route">
                <SearchableSelect
                  id="treatment-route"
                  value={newTreatment.route ?? ''}
                  onChange={(val) =>
                    setNewTreatment({ ...newTreatment, route: String(val) })
                  }
                  options={[
                    { value: '', label: 'Not recorded' },
                    ...Object.entries(ROUTE_TO_CODE).map(([label, code]) => ({
                      value: code,
                      label,
                    })),
                  ]}
                  columnHeaders={false}
                />
              </Field>
              <Field
                label={t('mhMeatWithdrawalPeriodDays')}
                htmlFor="treatment-withdrawal"
              >
                <input
                  id="treatment-withdrawal"
                  type="number"
                  min="0"
                  value={newTreatment.withdrawal_days ?? ''}
                  onChange={(e) =>
                    setNewTreatment({
                      ...newTreatment,
                      withdrawal_days:
                        e.target.value === ''
                          ? undefined
                          : Number(e.target.value),
                    })
                  }
                  className="nf-input w-full"
                />
              </Field>
              <Field
                label={t('mhAttendingVeterinarian')}
                htmlFor="treatment-vet"
              >
                <input
                  id="treatment-vet"
                  value={newTreatment.veterinarian ?? ''}
                  onChange={(e) =>
                    setNewTreatment({
                      ...newTreatment,
                      veterinarian: e.target.value,
                    })
                  }
                  className="nf-input w-full"
                />
              </Field>
            </div>
            {treatmentError && (
              <p role="alert" className="text-sm text-(--danger)">
                {treatmentError}
              </p>
            )}
          </section>
        </fieldset>
      </Dialog>
    </div>
  );
}
