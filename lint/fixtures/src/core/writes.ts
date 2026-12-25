// biome-ignore lint/plugin/revisions-stay: a retraction
import { deleteRecord, putRecord } from "@lichen-wiki/client/pds-write";

// biome-ignore lint/plugin/revisions-stay: a re-exported retraction
export { deleteRecord as retract } from "@lichen-wiki/client/pds-write";

export const writes = [deleteRecord, putRecord];
