ALTER TABLE digital_development_rounds ADD COLUMN board_brief jsonb;

-- The original check still applies to every existing or legacy publication.
-- The new mode cannot be represented by an invented customer comment.
ALTER TABLE digital_development_rounds
 DROP CONSTRAINT digital_development_rounds_check1,
 ADD CONSTRAINT digital_development_rounds_publication_explanation CHECK (
  (board_brief IS NULL AND (
   (origin='内部发现' AND length(btrim(internal_problem))>0 AND customer_comment='') OR
   (origin<>'内部发现' AND length(btrim(customer_comment))>0 AND internal_problem='')
  )) OR (board_brief IS NOT NULL AND board_only AND origin='客户新增要求'
   AND customer_comment='' AND internal_problem='' AND return_task_id IS NULL
   AND COALESCE(CASE WHEN jsonb_typeof(board_brief)='object'
     AND board_brief ?& array['basisVersion','note','references','uploads']
     AND jsonb_typeof(board_brief->'basisVersion')='number'
     AND jsonb_typeof(board_brief->'note')='string'
     AND jsonb_typeof(board_brief->'references')='array'
     AND jsonb_typeof(board_brief->'uploads')='array'
    THEN board_brief->>'basisVersion' ~ '^[1-9][0-9]*$'
     AND (board_brief->>'basisVersion')::numeric=document_version-1
     AND char_length(board_brief->>'note')<=4000
     AND (length(btrim(board_brief->>'note'))>0 OR jsonb_array_length(board_brief->'references')>0 OR jsonb_array_length(board_brief->'uploads')>0)
    ELSE false END,false)
  )
 );
