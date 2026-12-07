(() => {
  function create(config) {
    const {
      state,
      ui,
      storageKeys,
      buildJourneyPayload,
      buildJourneyFilePayload,
      normalizeImportedJourneyPayload,
      applyJourneyPayload,
      focusImportedTrek,
      createNewJourneyWorkspace,
      markJourneyDirty,
      updateRawView,
      setStatus,
      confirmAction
    } = config;

    function listJourneyEntries() {
      return Object.values(state.journeys || {}).sort((a, b) => {
        const aTime = Number(a?.updatedAt || a?.createdAt || 0);
        const bTime = Number(b?.updatedAt || b?.createdAt || 0);
        return bTime - aTime;
      });
    }

    function suggestJourneyName() {
      const existing = new Set(listJourneyEntries().map(j => String(j?.name || '').trim().toLowerCase()));
      let i = 1;
      while (existing.has(`journey ${i}`)) i += 1;
      return `Journey ${i}`;
    }

    let storageError = '';
    let failedAction = '';
    let failedSaveName = '';
    let savingDraft = false;
    let focusPinInput = false;

    function persistJourneysToStorage(journeys, currentId, action) {
      const { journeyStorageKey, currentJourneyStorageKey } = storageKeys;
      let previousId;
      let pointerChanged = false;
      try {
        const libraryChanged = journeys !== state.journeys;
        const serialized = libraryChanged ? JSON.stringify(journeys) : null;
        previousId = localStorage.getItem(currentJourneyStorageKey);
        if (previousId !== currentId) {
          localStorage.setItem(currentJourneyStorageKey, currentId);
          pointerChanged = true;
        }
        // Write the library last so a failed write leaves saved trek data intact.
        if (libraryChanged) localStorage.setItem(journeyStorageKey, serialized);
      } catch (err) {
        if (pointerChanged) {
          try {
            if (previousId === null) localStorage.removeItem(currentJourneyStorageKey);
            else localStorage.setItem(currentJourneyStorageKey, previousId);
          } catch (rollbackError) {
            console.warn('Failed to restore the active trek selection:', rollbackError);
          }
        }
        console.warn('Failed to persist journeys:', err);
        const hasWorkspace = state.currentJourneyId || state.journeyDirty;
        const recovery = hasWorkspace ? 'Your current trek is still open.' : 'Try this action again.';
        const message = `Could not ${action} in browser storage. ${recovery}`;
        if (storageError !== message) setStatus('', 'Journey');
        storageError = message;
        failedAction = action;
        ui.journeyDialogOutcome.textContent = '';
        syncJourneyUI();
        return false;
      }
      state.journeys = journeys;
      storageError = '';
      failedAction = '';
      failedSaveName = '';
      return true;
    }

    function loadJourneysFromStorage() {
      try {
        const raw = localStorage.getItem(storageKeys.journeyStorageKey);
        const currentId = localStorage.getItem(storageKeys.currentJourneyStorageKey) || '';
        const parsed = raw ? JSON.parse(raw) : {};
        state.journeys = parsed && typeof parsed === 'object' ? parsed : {};
        state.currentJourneyId = currentId && state.journeys[currentId] ? currentId : '';
      } catch (err) {
        console.warn('Failed to load journeys:', err);
        state.journeys = {};
        state.currentJourneyId = '';
      }
    }

    function renderJourneyList() {
      if (!ui.journeyList) return;
      const focusedButton = document.activeElement;
      const focusedRow = focusedButton?.closest('.journey-row');
      const focusedId = focusedRow?.dataset.journeyId;
      const focusedAction = focusedButton?.classList.contains('journey-delete-btn')
        ? '.journey-delete-btn'
        : '.journey-row-select';
      let replacement;
      ui.journeyList.innerHTML = '';
      const current = state.currentJourneyId ? state.journeys[state.currentJourneyId] : null;
      if (!current) {
        const draft = document.createElement('div');
        draft.className = 'panel-status ds-status';
        draft.textContent = state.journeyDirty
          ? 'Working in an unsaved trek.'
          : 'No saved trek is currently active.';
        ui.journeyList.appendChild(draft);
      }
      for (const entry of listJourneyEntries()) {
        const row = document.createElement('div');
        row.className = `journey-row${entry.id === state.currentJourneyId ? ' is-active' : ''}`;
        row.dataset.journeyId = entry.id;
        const meta = [];
        const pinCount = Array.isArray(entry.pins) ? entry.pins.length : 0;
        meta.push(`${pinCount} pin${pinCount === 1 ? '' : 's'}`);
        if (entry.createdAt) {
          const createdLabel = new Date(entry.createdAt).toLocaleDateString([], {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
          });
          meta.push(
            `Created ${createdLabel}`
          );
        }
        const main = document.createElement('div');
        main.className = 'journey-row-main';
        const selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = 'journey-row-select';
        if (entry.id === state.currentJourneyId) selectBtn.setAttribute('aria-current', 'true');
        selectBtn.title = `Load ${entry.name || 'journey'}`;
        const title = document.createElement('span');
        title.className = 'journey-row-title';
        title.textContent = entry.name || 'Journey';
        const metaLine = document.createElement('span');
        metaLine.className = 'journey-row-meta';
        metaLine.textContent = meta.join(' | ');
        selectBtn.addEventListener('click', () => loadJourneyFromModal(entry.id));
        selectBtn.append(title, metaLine);
        main.appendChild(selectBtn);
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'ds-btn ds-btn-danger ds-btn-icon journey-delete-btn';
        deleteBtn.title = `Delete ${entry.name || 'journey'}`;
        deleteBtn.setAttribute('aria-label', deleteBtn.title);
        deleteBtn.innerHTML = '<i class="iconoir-trash" aria-hidden="true"></i>';
        deleteBtn.addEventListener('click', () => deleteJourneyById(entry.id));
        const actions = document.createElement('div');
        actions.className = 'journey-row-actions';
        actions.appendChild(deleteBtn);
        row.append(main, actions);
        ui.journeyList.appendChild(row);
        if (entry.id === focusedId) replacement = row.querySelector(focusedAction);
      }
      if (focusedRow) {
        (replacement || ui.journeyList.querySelector('[aria-current="true"]') || ui.openCreateJourney)?.focus();
      }
    }

    function syncStorageRecovery(hasWorkspace) {
      const { journeyRecoveryText, journeyRecoveryActions, journeyRecoveryRetry,
        journeyDialogFeedback, journeyDialogRecoveryActions } = ui;
      const canExport = !!storageError && hasWorkspace;
      const shellHadFocus = journeyRecoveryActions.contains(document.activeElement);
      const dialogHadFocus = journeyDialogRecoveryActions.contains(document.activeElement);
      if (journeyRecoveryText.textContent !== storageError) journeyRecoveryText.textContent = storageError;
      journeyRecoveryActions.hidden = !canExport;
      journeyRecoveryRetry.hidden = failedAction !== 'save trek';

      journeyDialogFeedback.hidden = !storageError;
      journeyDialogFeedback.dataset.status = 'error';
      if (journeyDialogFeedback.textContent !== storageError) journeyDialogFeedback.textContent = storageError;
      journeyDialogRecoveryActions.hidden = !canExport;
      if (!canExport && shellHadFocus) ui.headerJourneyBtn.focus();
      if (!canExport && dialogHadFocus) {
        (ui.journeyCreatePage.hidden ? ui.saveJourneyNow : ui.confirmCreateJourney).focus();
      }
    }

    function reportJourneyResult(text, scope, type) {
      setStatus(text, scope, type);
      if (!ui.journeyDialog.open) return;
      ui.journeyDialogOutcome.dataset.status = type;
      ui.journeyDialogOutcome.textContent = text;
    }

    function syncJourneyUI() {
      const current = state.currentJourneyId ? state.journeys[state.currentJourneyId] : null;
      const hasDraft = !current && state.journeyDirty;
      const hasWorkspace = !!current || hasDraft;
      syncStorageRecovery(hasWorkspace);
      ui.trekStart.hidden = hasWorkspace;
      ui.trekDraft.hidden = !hasDraft;
      ui.pinImportGroup.hidden = !hasWorkspace;
      ui.pinListGroup.hidden = !hasWorkspace;
      if (ui.headerJourneyName) {
        ui.headerJourneyName.textContent = current
          ? current.name
          : (state.journeyDirty ? 'Unsaved Trek' : 'New Trek');
      }
      const updatedLabel = current?.updatedAt
        ? new Date(current.updatedAt).toLocaleString([], {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit'
          })
        : '';
      if (ui.journeyStatusText) {
        ui.journeyStatusText.textContent = current
          ? (state.journeyDirty
              ? `${current.name} has unsaved local changes. Major edits auto-save locally after a short pause.`
              : `${current.name} is saved locally. Major edits auto-save locally.`)
          : hasDraft ? 'Save this trek to keep your current pins and settings.' : 'Choose an existing trek or create a fresh one.';
      } else if (ui.journeyStatus) {
        ui.journeyStatus.textContent = current
          ? `${current.name}${state.journeyDirty ? ' has unsaved local changes.' : ' is saved locally.'}`
          : 'Choose an existing trek or create a fresh one.';
      }
      if (ui.journeyStatusBadge) {
        ui.journeyStatusBadge.textContent = storageError ? 'Storage error' : current
          ? (state.journeyDirty
              ? 'Autosave pending'
              : (updatedLabel ? `Saved ${updatedLabel}` : 'Saved locally'))
          : hasDraft ? 'Unsaved draft' : 'No active trek';
      }
      if (ui.confirmCreateJourney) {
        ui.confirmCreateJourney.disabled = !ui.journeyName?.value.trim();
        ui.confirmCreateJourney.textContent = savingDraft
          ? (failedAction === 'save trek' ? 'Retry Save' : 'Save Trek')
          : 'Create Trek';
      }
      if (ui.saveJourneyNow) {
        ui.saveJourneyNow.disabled = !hasWorkspace;
        ui.saveJourneyNow.textContent = failedAction === 'save trek'
          ? 'Retry Save'
          : hasDraft ? 'Save Trek' : 'Save Now';
      }
      renderJourneyList();
    }

    function saveCurrentJourney(options = {}) {
      const { silent = false, name: overrideName } = options;
      const current = state.currentJourneyId ? state.journeys[state.currentJourneyId] : null;
      const name = String(overrideName || current?.name || ui.journeyName?.value || suggestJourneyName()).trim() || suggestJourneyName();
      const hadStorageError = !!storageError;
      const payload = buildJourneyPayload(name);
      if (!persistJourneysToStorage({ ...state.journeys, [payload.id]: payload }, payload.id, 'save trek')) {
        failedSaveName = name;
        return false;
      }
      state.currentJourneyId = payload.id;
      if (ui.journeyName && ui.journeyCreatePage?.hidden !== false) ui.journeyName.value = payload.name;
      markJourneyDirty(false);
      if (!silent || hadStorageError) reportJourneyResult(`Saved journey ${payload.name}.`, 'Journey', 'success');
      updateRawView();
      return true;
    }

    function flushCurrentJourney() {
      if (state.metadataDirty) {
        const message = 'Save or cancel your pin metadata edits before changing treks.';
        setStatus(message, 'Journey', 'warn');
        if (ui.journeyDialog?.open) {
          ui.journeyDialogFeedback.textContent = message;
          ui.journeyDialogFeedback.hidden = false;
          ui.journeyDialogFeedback.dataset.status = 'warn';
        }
        return false;
      }
      return !state.currentJourneyId || !state.journeyDirty || saveCurrentJourney({ silent: true });
    }

    async function deleteJourneyById(journeyId) {
      const entry = state.journeys[journeyId];
      if (!entry) return;
      const ok = await confirmAction({
        title: 'Delete Trek?',
        message: `This removes "${entry.name}" from local saved treks.`,
        confirmLabel: 'Delete Trek',
        danger: true
      });
      if (!ok || !Object.hasOwn(state.journeys, journeyId)) return;
      const deletingActive = journeyId === state.currentJourneyId;
      const next = deletingActive ? listJourneyEntries().find(item => item.id !== journeyId) : null;
      const currentId = deletingActive ? (next?.id || '') : state.currentJourneyId;
      const journeys = { ...state.journeys };
      delete journeys[journeyId];
      if (!persistJourneysToStorage(journeys, currentId, 'delete trek')) return;

      if (next) applyJourneyPayload(next, { silent: true });
      else if (deletingActive) {
        createNewJourneyWorkspace();
      } else syncJourneyUI();
      reportJourneyResult(`Deleted journey ${entry.name}.`, 'Journey', 'warn');
    }

    function openJourneyDialog() {
      if (!ui.journeyDialog?.showModal) return;
      savingDraft = false;
      focusPinInput = false;
      ui.journeyDialogOutcome.textContent = '';
      if (ui.journeyListPage) ui.journeyListPage.hidden = false;
      if (ui.journeyCreatePage) ui.journeyCreatePage.hidden = true;
      ui.journeyDialog?.setAttribute('aria-labelledby', 'journeyListTitle');
      if (ui.journeyName) ui.journeyName.value = suggestJourneyName();
      syncJourneyUI();
      ui.journeyDialog.showModal();
      (ui.journeyList?.querySelector('[aria-current="true"]') || ui.openCreateJourney)?.focus();
    }

    function closeJourneyDialog() {
      ui.journeyDialog?.close?.();
    }

    function showJourneyCreateComposer({ saveDraft = false, focusPins = false } = {}) {
      savingDraft = saveDraft;
      focusPinInput = focusPins;
      ui.journeyCreateTitle.textContent = saveDraft ? 'Save Trek' : 'New Trek';
      ui.journeyCreateDescription.textContent = saveDraft
        ? 'Name this trek to keep its pins and settings.'
        : 'Create a fresh trek and start with a clean workspace.';
      if (ui.journeyListPage) ui.journeyListPage.hidden = true;
      if (ui.journeyCreatePage) ui.journeyCreatePage.hidden = false;
      ui.journeyDialog?.setAttribute('aria-labelledby', 'journeyCreateTitle');
      if (ui.journeyName) {
        ui.journeyName.value = (saveDraft && failedSaveName) || suggestJourneyName();
        ui.journeyName.focus();
        ui.journeyName.select();
      }
      syncJourneyUI();
    }

    function hideJourneyCreateComposer() {
      if (ui.journeyListPage) ui.journeyListPage.hidden = false;
      if (ui.journeyCreatePage) ui.journeyCreatePage.hidden = true;
      ui.journeyDialog?.setAttribute('aria-labelledby', 'journeyListTitle');
      if (ui.journeyName) ui.journeyName.value = '';
      syncJourneyUI();
      (savingDraft ? ui.saveJourneyNow : ui.openCreateJourney)?.focus();
      savingDraft = false;
      focusPinInput = false;
    }

    async function confirmLeavingDraft(message, confirmLabel) {
      if (!state.journeyDirty || state.currentJourneyId) return true;
      return confirmAction({
        title: 'Discard Unsaved Trek?',
        message,
        confirmLabel,
        danger: true
      });
    }

    async function loadJourneyFromModal(journeyId) {
      if (!Object.hasOwn(state.journeys, journeyId)) return;
      if (journeyId === state.currentJourneyId) {
        closeJourneyDialog();
        return;
      }
      if (!await confirmLeavingDraft('Loading another trek will discard the current unsaved workspace.', 'Discard And Load')) return;
      if (!flushCurrentJourney()) return;
      const next = state.journeys[journeyId];
      if (!next || !persistJourneysToStorage(state.journeys, journeyId, 'switch treks')) return;
      applyJourneyPayload(next);
      closeJourneyDialog();
    }

    async function confirmCreateJourney() {
      const name = ui.journeyName?.value.trim();
      if (!name) return;
      const focusPins = focusPinInput;
      if (savingDraft) {
        if (!flushCurrentJourney() || !saveCurrentJourney({ name })) return;
        hideJourneyCreateComposer();
        closeJourneyDialog();
        if (focusPins) ui.pinData.focus();
        return;
      }
      if (!await confirmLeavingDraft('Creating a fresh trek will discard the current unsaved workspace.', 'Discard And Create')) return;
      if (!flushCurrentJourney()) return;

      const payload = buildJourneyPayload(name, { fresh: true });
      if (!persistJourneysToStorage({ ...state.journeys, [payload.id]: payload }, payload.id, 'create trek')) return;
      createNewJourneyWorkspace();
      applyJourneyPayload(payload, { silent: true });
      setStatus(`Created trek ${name}.`, 'Journey', 'success');
      hideJourneyCreateComposer();
      closeJourneyDialog();
      if (focusPins) ui.pinData.focus();
    }

    function exportCurrentJourneyToFile() {
      try {
        const name = (state.currentJourneyId && state.journeys[state.currentJourneyId]?.name) || failedSaveName || ui.journeyName?.value.trim() || suggestJourneyName();
        const payload = buildJourneyFilePayload(name);
        const safeName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'journey';
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safeName}.trekulate.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        reportJourneyResult(`Exported journey ${name}.`, 'Export', 'success');
      } catch (err) {
        console.error(err);
        reportJourneyResult('Journey export failed.', 'Export', 'error');
      }
    }

    let importingTrek = false;

    async function importJourneyFromFile(file) {
      if (!file || importingTrek) return;
      const workspaceRevision = state.journeyWorkspaceRevision;
      const opener = ui.importTrekButtons.find(button => button === document.activeElement);
      importingTrek = true;
      ui.importTrekButtons.forEach(button => { button.disabled = true; });
      setStatus('Reading trek file.', 'Import', 'info');
      try {
        const text = await file.text();
        if (workspaceRevision !== state.journeyWorkspaceRevision) return;
        const parsed = JSON.parse(text);
        const journey = normalizeImportedJourneyPayload(parsed);
        if (!await confirmLeavingDraft('Importing a trek will discard the current unsaved workspace.', 'Discard And Import')) {
          if (workspaceRevision === state.journeyWorkspaceRevision) setStatus('Trek import canceled.', 'Import');
          return;
        }
        const existing = Object.hasOwn(state.journeys, journey.id) ? state.journeys[journey.id] : null;
        if (existing) {
          const ok = await confirmAction({
            title: 'Replace Existing Trek?',
            message: `Importing will replace the local saved trek "${existing.name}".`,
            confirmLabel: 'Replace Trek',
            danger: true
          });
          if (!ok) {
            if (workspaceRevision === state.journeyWorkspaceRevision) setStatus('Trek import canceled.', 'Import');
            return;
          }
        }
        if (workspaceRevision !== state.journeyWorkspaceRevision || !flushCurrentJourney()) return;

        const imported = {
          ...journey,
          createdAt: Number(journey.createdAt || Date.now()),
          updatedAt: Date.now()
        };
        if (!persistJourneysToStorage({ ...state.journeys, [imported.id]: imported }, imported.id, 'import trek')) return;
        applyJourneyPayload(imported, { silent: true });
        const pins = imported.pins.length;
        const routePoints = imported.path?.length ?? 0;
        setStatus(`Imported ${journey.name} with ${pins} ${pins === 1 ? 'pin' : 'pins'}, ${routePoints} route ${routePoints === 1 ? 'point' : 'points'} from the file.`, 'Import', 'success');
        focusImportedTrek();
      } catch (err) {
        if (workspaceRevision !== state.journeyWorkspaceRevision) return;
        const reason = err?.message ? ` ${err.message}` : '';
        setStatus(`Trek import failed. No points were imported.${reason}`, 'Import', 'error');
      } finally {
        importingTrek = false;
        ui.importTrekButtons.forEach(button => { button.disabled = false; });
        if (opener?.getClientRects().length && document.activeElement === document.body) opener.focus();
        if (ui.importJourneyFile) ui.importJourneyFile.value = '';
      }
    }

    ui.journeyRecoveryRetry.addEventListener('click', () => {
      if (state.currentJourneyId) saveCurrentJourney();
      else if (state.journeyDirty) {
        openJourneyDialog();
        showJourneyCreateComposer({ saveDraft: true, focusPins: true });
      }
    });
    ui.journeyRecoveryExport.addEventListener('click', exportCurrentJourneyToFile);
    ui.journeyDialogRecoveryExport.addEventListener('click', exportCurrentJourneyToFile);

    return {
      listJourneyEntries,
      suggestJourneyName,
      loadJourneysFromStorage,
      renderJourneyList,
      syncJourneyUI,
      saveCurrentJourney,
      deleteJourneyById,
      openJourneyDialog,
      closeJourneyDialog,
      showJourneyCreateComposer,
      hideJourneyCreateComposer,
      loadJourneyFromModal,
      confirmCreateJourney,
      exportCurrentJourneyToFile,
      importJourneyFromFile
    };
  }

  window.TrekulateJourneys = {
    create
  };
})();

