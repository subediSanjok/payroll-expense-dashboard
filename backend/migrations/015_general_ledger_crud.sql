CREATE POLICY accounting_journals_delete_draft ON accounting_journals
  FOR DELETE USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
    AND status = 'draft'
    AND (
      created_by_user_id = NULLIF(current_setting('app.user_id', true), '')
      OR current_setting('app.role', true) IN ('owner', 'admin')
    )
  );

CREATE POLICY accounting_journal_lines_delete_draft ON accounting_journal_lines
  FOR DELETE USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
    AND EXISTS (
      SELECT 1 FROM accounting_journals journal
      WHERE journal.workspace_id = accounting_journal_lines.workspace_id
        AND journal.id = accounting_journal_lines.journal_id
        AND journal.legal_entity_id = accounting_journal_lines.legal_entity_id
        AND journal.status = 'draft'
        AND (
          journal.created_by_user_id = NULLIF(current_setting('app.user_id', true), '')
          OR current_setting('app.role', true) IN ('owner', 'admin')
        )
    )
  );
