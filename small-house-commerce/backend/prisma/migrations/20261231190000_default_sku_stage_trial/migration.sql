-- New SKUs default to the TRIAL sales stage; existing rows keep their stage.
ALTER TABLE "skus" ALTER COLUMN "sales_stage" SET DEFAULT 'TRIAL';
