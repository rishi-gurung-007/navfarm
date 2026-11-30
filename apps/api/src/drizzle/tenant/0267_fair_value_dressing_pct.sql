-- 30 Nov 2026 (fair value review, gap A): Triple C values pigs by CDM (cold dressed mass) x price per kg CDM, and CDM = live weight x dressing %
-- (their "CDM Calculations" sheet: 76.9 kg live at week 18 is 47.68 kg CDM, 62%). `item_fair_value_rate.dressing_pct` is that %: on a CDM-based rate
-- with a dressing %, the expected weight is the live weight and the run prices weight x dressing % x price. Without one, the weight is taken as typed
-- (already CDM, or live on a live-weight rate), exactly as before. Additive: no rate gets a dressing % from this migration.
ALTER TABLE `item_fair_value_rate` ADD `dressing_pct` decimal(5,2);
