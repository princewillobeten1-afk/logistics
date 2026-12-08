import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LOGISTICS_LOCAL_STORE_PATH = join(
  tmpdir(),
  "logistics-local-store.test.json",
);
process.env.LOGISTICS_QA_STORE_PATH = join(
  tmpdir(),
  "logistics-qa-store.test.json",
);
