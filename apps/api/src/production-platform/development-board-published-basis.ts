/** The caller has already joined the single published instruction pointer.
 * Its old round stays current only across an unbroken chain of the new
 * same-source board-only publications. Ordinary revisions keep the old guard.
 * This predicate supplements existing assignment and order authorization. */
export function publishedInstructionRoundSql(alias:'p'|'bp'){
 const latest=`coalesce((SELECT max(recent.round_number) FROM digital_development_rounds recent WHERE recent.source_id=${alias}.source_id),1)`;
 return `(${alias}.source_round=${latest} OR (
  ${alias}.source_round<${latest} AND NOT EXISTS (
   SELECT 1 FROM digital_development_rounds newer WHERE newer.source_id=${alias}.source_id AND newer.round_number>${alias}.source_round
   AND (newer.based_on_round<>newer.round_number-1 OR to_jsonb(newer)->>'board_only' IS DISTINCT FROM 'true' OR to_jsonb(newer)->>'board_brief' IS NULL))))`;
}
