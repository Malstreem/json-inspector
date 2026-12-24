import './styles/index.css';
import { InspectorController } from './app/inspector-controller';
import { createEditor } from './editor/setup';
import { downloadGraphSvg } from './files/download-svg';
import { GraphView } from './graph/view';
import {
  setProcessingTime,
  initStatusBar,
  setCopyStatus,
  setNodeCount,
  setDocSize,
  setMaxDepth,
  clearError,
  setError,
} from './ui/status-bar';
import { initPaneResizer } from './ui/pane-resizer';
import { initFileDropAndPaste } from './ui/drop-overlay';
import { BreadcrumbsView } from './ui/breadcrumbs';
import { TypesDialogView } from './ui/types-dialog';
import { FetchDialogView } from './ui/fetch-dialog';
import { DiffDialogView } from './ui/diff-dialog';
import {
  createShareUrl,
  createShortShareUrl,
  getJsonFromHash,
  getShareIdFromUrl,
} from './files/url-share';
import { loadSnippetFromServer, saveSnippetToServer } from './files/api-client';
import { getSampleJSON } from './data/sample';

/**
 * VK_PROCESSKEY (229): Virtual key code emitted when an Input Method Editor (IME)
 * is actively composing or confirming candidate text (e.g. CJK character input).
 * Checked alongside `event.isComposing` to account for Safari's event-ordering quirk.
 */
const VK_PROCESSKEY = 229;

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Required application element not found: ${selector}`);
  }
  return element;
}

function init(): () => void {
  initStatusBar();
  const destroyPaneResizer = initPaneResizer();
  const appEvents = new AbortController();
  const { signal } = appEvents;

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
  if (isMac) {
    document.querySelectorAll<HTMLElement>('[data-platform-mod]').forEach((el) => {
      el.textContent = '⌘';
    });
  }

  const editorContainer = requireElement<HTMLDivElement>('#editor-container');
  const fileInput = requireElement<HTMLInputElement>('#file-input');
  const searchInput = requireElement<HTMLInputElement>('#search-input');
  const searchCounter = requireElement<HTMLElement>('#search-counter');
  const btnSearchPrev = requireElement<HTMLButtonElement>('#btn-search-prev');
  const btnSearchNext = requireElement<HTMLButtonElement>('#btn-search-next');
  const btnSearchFilter = requireElement<HTMLButtonElement>('#btn-search-filter');
  const dropOverlay = requireElement<HTMLDivElement>('#drop-overlay');
  const helpDialog = document.querySelector<HTMLDialogElement>('#help-dialog');
  const btnHelp = document.querySelector<HTMLButtonElement>('#btn-help');
  const buttons = {
    format: requireElement<HTMLButtonElement>('#btn-format'),
    minify: requireElement<HTMLButtonElement>('#btn-minify'),
    copyDoc: requireElement<HTMLButtonElement>('#btn-copy-doc'),
    sample: requireElement<HTMLButtonElement>('#btn-sample'),
    open: requireElement<HTMLButtonElement>('#btn-open'),
    fit: requireElement<HTMLButtonElement>('#btn-fit'),
    collapseAll: requireElement<HTMLButtonElement>('#btn-collapse-all'),
    expandAll: requireElement<HTMLButtonElement>('#btn-expand-all'),
    zoomIn: requireElement<HTMLButtonElement>('#btn-zoom-in'),
    zoomOut: requireElement<HTMLButtonElement>('#btn-zoom-out'),
    export: requireElement<HTMLButtonElement>('#btn-export'),
    types: requireElement<HTMLButtonElement>('#btn-types'),
    diff: requireElement<HTMLButtonElement>('#btn-diff'),
    fetch: requireElement<HTMLButtonElement>('#btn-fetch'),
    share: requireElement<HTMLButtonElement>('#btn-share'),
  };
  const hashJson = getJsonFromHash();
  const shareId = hashJson ? null : getShareIdFromUrl();
  const initialJson = hashJson ?? getSampleJSON();

  const typesDialog = new TypesDialogView(
    {
      dialog: requireElement<HTMLDialogElement>('#types-dialog'),
      rootNameInput: requireElement<HTMLInputElement>('#types-root-name'),
      typeAliasCheckbox: requireElement<HTMLInputElement>('#types-use-type'),
      codeBlock: requireElement<HTMLElement>('#types-code-block'),
      btnCopy: requireElement<HTMLButtonElement>('#btn-copy-types'),
      btnClose: requireElement<HTMLButtonElement>('#btn-close-types'),
    },
    () => editor.getValue(),
    setCopyStatus
  );

  const fetchDialog = new FetchDialogView(
    {
      dialog: requireElement<HTMLDialogElement>('#fetch-dialog'),
      urlInput: requireElement<HTMLInputElement>('#fetch-url-input'),
      presetButtons: document.querySelectorAll<HTMLButtonElement>('.preset-tag'),
      btnSubmit: requireElement<HTMLButtonElement>('#btn-submit-fetch'),
      btnClose: requireElement<HTMLButtonElement>('#btn-close-fetch'),
      statusEl: requireElement<HTMLElement>('#fetch-status'),
    },
    {
      onLoaded: (content, sourceName) => {
        if (isDestroyed) return;
        editor.setValue(content);
        void updateDocument(content).then(() => {
          if (!isDestroyed) {
            controller.fitToView();
            setCopyStatus(`Fetched from ${sourceName}`, false);
          }
        });
      },
      onError: (message) => {
        if (!isDestroyed) setError(message);
      },
    }
  );

  const diffDialog = new DiffDialogView(
    {
      dialog: requireElement<HTMLDialogElement>('#diff-dialog'),
      inputA: requireElement<HTMLTextAreaElement>('#diff-input-a'),
      inputB: requireElement<HTMLTextAreaElement>('#diff-input-b'),
      btnUseCurrent: requireElement<HTMLButtonElement>('#btn-diff-use-current'),
      btnSwap: requireElement<HTMLButtonElement>('#btn-diff-swap'),
      btnCompare: requireElement<HTMLButtonElement>('#btn-diff-compare'),
      btnClose: requireElement<HTMLButtonElement>('#btn-close-diff'),
      summaryEl: requireElement<HTMLElement>('#diff-summary'),
      resultsEl: requireElement<HTMLElement>('#diff-results'),
    },
    {
      getCurrentJson: () => editor.getValue(),
      onSelectPath: (path) => {
        if (isDestroyed) return;
        editor.selectPath(path);
        controller.highlightPath(path);
        breadcrumbs.setPath(path);
      },
    }
  );

  const breadcrumbBar = requireElement<HTMLElement>('#breadcrumb-bar');
  const btnCopyBreadcrumb = document.querySelector<HTMLButtonElement>('#btn-copy-breadcrumb');
  const breadcrumbs = new BreadcrumbsView(breadcrumbBar, btnCopyBreadcrumb, {
    onNavigatePath: (path) => {
      if (isDestroyed) return;
      editor.selectPath(path);
      controller.highlightPath(path);
      breadcrumbs.setPath(path);
    },
    onCopyStatus: setCopyStatus,
  });

  const graphAnnouncer = requireElement<HTMLElement>('#graph-announcer');
  let controller: InspectorController;
  const graphView = new GraphView(
    requireElement<HTMLCanvasElement>('#graph-canvas'),
    {
      onRowToggle: () => controller.refresh(),
      onCopyStatus: setCopyStatus,
      onSelectPath: (path) => {
        if (!isDestroyed) {
          editor.selectPath(path);
          breadcrumbs.setPath(path);
        }
      },
      onAnnounce: (message) => {
        graphAnnouncer.textContent = message;
      },
    }
  );
  controller = new InspectorController(graphView, {
    onNodeCount: setNodeCount,
    onProcessingTime: setProcessingTime,
    onDocSize: setDocSize,
    onMaxDepth: setMaxDepth,
    onError: (message) => {
      if (message === null) clearError();
      else setError(message);
    },
    onSearchMatchChange: (current, total) => {
      if (total === 0) {
        searchCounter.textContent = searchInput.value ? '0/0' : '';
        btnSearchPrev.hidden = true;
        btnSearchNext.hidden = true;
      } else {
        searchCounter.textContent = `${current}/${total}`;
        btnSearchPrev.hidden = false;
        btnSearchNext.hidden = false;
      }
    },
  });

  let documentTimer: ReturnType<typeof setTimeout> | null = null;
  let cursorPathTimer: ReturnType<typeof setTimeout> | null = null;
  const editor = createEditor(editorContainer, {
    initialContent: initialJson,
    onChange: (source) => {
      controller.invalidatePendingRequests();
      if (documentTimer) clearTimeout(documentTimer);
      documentTimer = setTimeout(() => updateDocument(source), 200);
    },
    onCursorPath: (path) => {
      if (isDestroyed) return;
      if (cursorPathTimer) clearTimeout(cursorPathTimer);
      cursorPathTimer = setTimeout(() => {
        controller.highlightPath(path);
        breadcrumbs.setPath(path);
      }, 250);
    },
  });
  let isDestroyed = false;

  function updateDocument(source: string): Promise<void> {
    if (documentTimer) clearTimeout(documentTimer);
    documentTimer = null;
    return controller.setDocument(source);
  }

  if (shareId) {
    setCopyStatus('Loading shared snippet…', false);
    void loadSnippetFromServer(shareId)
      .then((loaded) => {
        if (isDestroyed) return;
        editor.setValue(loaded);
        return updateDocument(loaded).then(() => {
          if (!isDestroyed) {
            controller.fitToView();
            setCopyStatus('Loaded JSON from shared link', false);
          }
        });
      })
      .catch((err: unknown) => {
        if (!isDestroyed) {
          const message = err instanceof Error ? err.message : 'Failed to load shared snippet';
          setError(message);
        }
      });
  } else {
    void updateDocument(initialJson).then(() => {
      if (!isDestroyed && editor.getValue() === initialJson) {
        controller.fitToView();
        if (hashJson) {
          setCopyStatus('Loaded JSON from shared link', false);
        }
      }
    });
  }

  const destroyDropAndPaste = initFileDropAndPaste(dropOverlay, {
    onJsonLoaded: (content, sourceName) => {
      if (isDestroyed) return;
      editor.setValue(content);
      void updateDocument(content).then(() => {
        if (!isDestroyed) {
          controller.fitToView();
          setCopyStatus(`Loaded from ${sourceName}`, false);
        }
      });
    },
    onError: (message) => {
      if (!isDestroyed) setError(message);
    },
  });

  buttons.format.addEventListener('click', () => {
    void controller.formatDocument(editor.getValue()).then((formatted) => {
      if (!isDestroyed && formatted !== null) editor.setValue(formatted);
    });
  }, { signal });

  buttons.minify.addEventListener('click', () => {
    const content = editor.getValue();
    try {
      const parsed = JSON.parse(content);
      editor.setValue(JSON.stringify(parsed));
      setCopyStatus('JSON minified', false);
    } catch (e) {
      setError((e as Error).message);
    }
  }, { signal });

  buttons.copyDoc.addEventListener('click', () => {
    const content = editor.getValue();
    navigator.clipboard
      .writeText(content)
      .then(() => {
        setCopyStatus('Copied JSON document to clipboard', false);
      })
      .catch(() => {
        setError('Failed to copy document');
      });
  }, { signal });

  buttons.sample.addEventListener('click', () => {
    const sample = getSampleJSON();
    editor.setValue(sample);
    void updateDocument(sample).then(() => {
      if (!isDestroyed && editor.getValue() === sample) controller.fitToView();
    });
  }, { signal });

  buttons.open.addEventListener('click', () => fileInput.click(), { signal });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) {
      void file.text()
        .then((source) => {
          if (isDestroyed) return;
          editor.setValue(source);
          updateDocument(source);
        })
        .catch((error: unknown) => {
          if (isDestroyed) return;
          const detail = error instanceof Error ? `: ${error.message}` : '';
          setError(`Unable to read ${file.name}${detail}`);
        });
    }
    fileInput.value = '';
  }, { signal });

  buttons.fit.addEventListener('click', () => controller.fitToView(), { signal });
  buttons.collapseAll.addEventListener('click', () => controller.collapseAll(), { signal });
  buttons.expandAll.addEventListener('click', () => controller.expandAll(), { signal });
  buttons.zoomIn.addEventListener('click', () => graphView.zoomIn(), { signal });
  buttons.zoomOut.addEventListener('click', () => graphView.zoomOut(), { signal });
  buttons.export.addEventListener('click', () => {
    const root = controller.getRoot();
    if (root) downloadGraphSvg(root);
  }, { signal });
  buttons.types.addEventListener('click', () => typesDialog.show(), { signal });
  buttons.diff.addEventListener('click', () => diffDialog.show(), { signal });
  buttons.fetch.addEventListener('click', () => fetchDialog.show(), { signal });
  buttons.share.addEventListener('click', () => {
    const content = editor.getValue();
    void (async () => {
      let shareUrl = '';
      let viaServer = false;

      try {
        JSON.parse(content);
        const saved = await saveSnippetToServer(content);
        shareUrl = createShortShareUrl(saved.id);
        viaServer = true;
      } catch (err) {
        if (err instanceof SyntaxError) {
          setError('Fix JSON syntax errors before sharing.');
          return;
        }
        // Fallback to client-side URL hash when backend is unavailable
        const result = createShareUrl(content);
        if (result.isTooLarge) {
          setError('Backend unreachable and document is too large for URL hash (>64 KB).');
          return;
        }
        shareUrl = result.url;
      }

      try {
        await navigator.clipboard.writeText(shareUrl);
        history.replaceState(null, '', shareUrl);
        setCopyStatus(
          viaServer ? 'Short share link copied to clipboard!' : 'Share link copied to clipboard!',
          false
        );
      } catch {
        setError('Failed to copy share link');
      }
    })();
  }, { signal });

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  searchInput.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => controller.search(searchInput.value), 150);
  }, { signal });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      if (event.isComposing || event.keyCode === VK_PROCESSKEY) {
        return;
      }
      event.preventDefault();
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = null;
      if (event.shiftKey) {
        controller.prevSearchMatch(searchInput.value);
      } else {
        controller.nextSearchMatch(searchInput.value);
      }
    } else if (event.key === 'Escape') {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = null;
      searchInput.value = '';
      controller.search('');
    }
  }, { signal });

  btnSearchPrev.addEventListener('click', () => {
    controller.prevSearchMatch(searchInput.value);
  }, { signal });

  btnSearchNext.addEventListener('click', () => {
    controller.nextSearchMatch(searchInput.value);
  }, { signal });

  btnSearchFilter.addEventListener('click', () => {
    const isFiltered = controller.toggleFilterMode();
    btnSearchFilter.setAttribute('aria-pressed', String(isFiltered));
  }, { signal });

  if (helpDialog && btnHelp && !('commandForElement' in HTMLButtonElement.prototype)) {
    btnHelp.addEventListener('click', () => {
      helpDialog.showModal();
    }, { signal });
  }

  if (helpDialog && !('closedBy' in HTMLDialogElement.prototype)) {
    helpDialog.addEventListener('click', (event) => {
      if (event.target === helpDialog) {
        helpDialog.close();
      }
    }, { signal });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const active = document.activeElement;
      const isInput =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        Boolean(active?.closest('.cm-editor'));
      if (!isInput && helpDialog && !helpDialog.open) {
        event.preventDefault();
        helpDialog.showModal();
      }
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      if (!editorContainer.contains(document.activeElement)) {
        event.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      event.shiftKey &&
      event.key.toLowerCase() === 'f'
    ) {
      event.preventDefault();
      void controller.formatDocument(editor.getValue()).then((content) => {
        if (!isDestroyed && content !== null) editor.setValue(content);
      });
    }

    if (event.altKey && event.key.toLowerCase() === 't') {
      event.preventDefault();
      typesDialog.show();
    }
  }, { signal });

  return () => {
    if (isDestroyed) return;
    isDestroyed = true;
    appEvents.abort();
    if (documentTimer) clearTimeout(documentTimer);
    if (cursorPathTimer) clearTimeout(cursorPathTimer);
    if (searchTimer) clearTimeout(searchTimer);
    editor.destroy();
    graphView.destroy();
    controller.destroy();
    destroyPaneResizer();
    destroyDropAndPaste();
  };
}

function startApp(): void {
  const destroy = init();
  window.addEventListener('pagehide', destroy, { once: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startApp, { once: true });
} else {
  startApp();
}
