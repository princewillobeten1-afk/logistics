-- 034_isf_cutoff_kind.sql
-- Adds ISF_10_2 (U.S. CBP Importer Security Filing, 24h pre-lading) to shipment_cutoffs.kind.

ALTER TABLE public.shipment_cutoffs
    DROP CONSTRAINT IF EXISTS shipment_cutoffs_kind_check;

ALTER TABLE public.shipment_cutoffs
    ADD CONSTRAINT shipment_cutoffs_kind_check
    CHECK (kind IN ('VGM', 'SI', 'ISF_10_2', 'AES_EEI', 'CUSTOMS', 'CY_ERD', 'DOC_CUTOFF', 'GATE_IN'));

INSERT INTO public.schema_migrations (version) VALUES ('034_isf_cutoff_kind')
    ON CONFLICT (version) DO NOTHING;
