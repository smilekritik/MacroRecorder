/**
 * @macro-recorder/desktop - Dirty Navigation Dialog
 * Navigation confirmation prompt.
 */

import React from 'react';
import { useLocalization } from '../../../hooks/useLocalization.js';
import { Modal } from '../../../design-system/Modal.js';
import { Button } from '../../../design-system/Button.js';
import type { DirtyNavigationPromptState } from '../hooks/useDirtyNavigation.js';

export interface DirtyNavigationDialogProps {
  readonly saving?: boolean;
  readonly error?: string;
  readonly state: DirtyNavigationPromptState | null;
}

export function DirtyNavigationDialog({
  state, saving = false, error,
}: DirtyNavigationDialogProps): React.ReactElement | null {
  const { t } = useLocalization();
  if (!state || !state.isOpen || !state.macro) return null;

  return (
    <Modal
      isOpen={state.isOpen}
      onClose={state.onCancel}
      title={t('There are unsaved changes')}
      maxWidth="max-w-md"
    >
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-[var(--color-text-secondary)] leading-relaxed">
          <span className="font-semibold text-[var(--color-text-primary)]">“{state.macro.name}”</span>
        </p>

        {error && <p role="alert">{error}</p>}
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Button disabled={saving} variant="base" onClick={state.onCancel}>
            {t('Cancel')}
          </Button>
          <Button disabled={saving} variant="danger" onClick={state.onDiscardAndProceed}>
            {t('Discard changes')}
          </Button>
          <Button disabled={saving} variant="save" onClick={state.onSaveAndProceed} autoFocus>
            {t('Save changes')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
