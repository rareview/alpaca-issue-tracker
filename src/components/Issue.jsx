import PropTypes from 'prop-types';

const { __, sprintf } = wp.i18n;
import { getTabsConfig } from '../utils/tabsConfig';
import { getProjectBoardUrl } from '../utils/projectBoardUrl';
import useIssueData from '../hooks/useIssueData';
import useUserManagement from '../hooks/useUserManagement';
import useLoadingStates from '../hooks/useLoadingStates';
import useAutoExpandTextarea from '../hooks/useAutoExpandTextarea';

import { processAssigneeChanges } from '../utils/assigneeUtils';
import { splitTextForHighlight } from '../utils/searchHighlight';
import {
  fetchIssue,
  fetchStatuses,
  fetchLabels,
  fetchIssueCommentCount,
  updateIssue,
  createIssue,
  createSubissue,
  deleteIssue,
} from '../services/issueApi';

import AssigneeSelector from './issue/AssigneeSelector';
import LabelsSelector from './issue/LabelsSelector';
import DeadlineControl from './issue/DeadlineControl';
import TabContent from './issue/TabContent';
import ErrorsTab from './issue/ErrorsTab';
import User from './User';
import Time from './Time';
import StarControl from './StarControl';
import { useWatchlist } from '../context/WatchlistContext';
import StatusPill from './StatusPill';
import CommentForm from './CommentForm';
import CancelButton from './CancelButton';
import {
  deleteIssueAttachment,
  uploadIssueAttachment,
} from '../utils/attachmentUpload';
import {
  postComment,
  postIssueMentionAuditComments,
} from '../utils/issueCommentHandler';

/* THEN access WordPress globals */
const { useState, useEffect, useRef, useMemo, useCallback, memo } = wp.element;

const {
  Modal,
  TabPanel,
  Button,
  Popover,
  Tooltip,
  Dropdown,
  MenuGroup,
  MenuItem,
  ToggleControl,
  Snackbar,
  TextareaControl,
  CheckboxControl,
} = wp.components;

const { decodeEntities } = wp.htmlEntities;

// ----- Memoized rows -----
const PriorityRow = memo(
  ({ isHighPriority, onChange, isLoading }) => (
    <div id="priority" className="alpaca-details-grid__item">
      <div className="alpaca-details-grid__label">
        {__('Priority', 'alpaca-issue-tracker')}
      </div>
      <div className="alpaca-details-grid__value alpaca-flex-align">
        <ToggleControl
          label={__('High Priority', 'alpaca-issue-tracker')}
          checked={isHighPriority}
          onChange={onChange}
          disabled={isLoading}
          __nextHasNoMarginBottom
          className="alpaca-priority-toggle"
        />
      </div>
    </div>
  ),
  (prev, next) =>
    prev.isLoading === next.isLoading &&
    prev.isHighPriority === next.isHighPriority,
);

const AssigneeRow = memo(
  ({ assignees, allUsers, allUserObjects, onChange, isLoading }) => (
    <div id="assignees" className="alpaca-details-grid__item">
      <div className="alpaca-details-grid__label">
        {__('Assignees', 'alpaca-issue-tracker')}
      </div>
      <div className="alpaca-details-grid__value alpaca-flex-align alpaca-issue-assignees-cell">
        <AssigneeSelector
          assignees={assignees}
          allUsers={allUsers}
          allUserObjects={allUserObjects}
          onChange={onChange}
          isLoading={isLoading}
        />
      </div>
    </div>
  ),
  (prev, next) =>
    prev.isLoading === next.isLoading &&
    prev.assignees.join(',') === next.assignees.join(',') &&
    prev.allUsers.join(',') === next.allUsers.join(',') &&
    prev.allUserObjects === next.allUserObjects,
);

const LabelsRow = memo(
  ({ labels, selectedIds, onChange, isLoading }) => (
    <div id="labels" className="alpaca-details-grid__item">
      <div className="alpaca-details-grid__label">
        {__('Labels', 'alpaca-issue-tracker')}
      </div>
      <div className="alpaca-details-grid__value alpaca-flex-align alpaca-issue-labels-cell">
        <LabelsSelector
          labels={labels}
          selectedIds={selectedIds}
          onChange={onChange}
          isLoading={isLoading}
        />
      </div>
    </div>
  ),
  (prev, next) =>
    prev.isLoading === next.isLoading &&
    prev.labels === next.labels &&
    prev.selectedIds.join(',') === next.selectedIds.join(','),
);

const DeadlineRow = memo(
  ({ deadline, onChange, onClear, isLoading }) => (
    <div id="deadline" className="alpaca-details-grid__item">
      <div className="alpaca-details-grid__label">
        {__('Due Date', 'alpaca-issue-tracker')}
      </div>
      <div className="alpaca-details-grid__value alpaca-flex-align">
        <DeadlineControl
          deadline={deadline}
          onChange={onChange}
          onClear={onClear}
          isLoading={isLoading}
        />
      </div>
    </div>
  ),
  (prev, next) =>
    prev.isLoading === next.isLoading && prev.deadline === next.deadline,
);

const EditableTitle = memo(
  ({
    isEditing,
    title,
    highlightQuery,
    onEditStart,
    onChange,
    onSave,
    onCancel,
    placeholder,
  }) => {
    const inputRef = useRef(null);
    const clickPointRef = useRef(null);
    // color is provided via CSS variable `--alpaca-search-highlight`

    const getCaretRangeFromPoint = useCallback((x, y) => {
      if (typeof document.caretPositionFromPoint === 'function') {
        const position = document.caretPositionFromPoint(x, y);
        if (position) {
          const range = document.createRange();
          range.setStart(position.offsetNode, position.offset);
          range.collapse(true);
          return range;
        }
      }

      if (typeof document.caretRangeFromPoint === 'function') {
        return document.caretRangeFromPoint(x, y);
      }

      return null;
    }, []);

    useEffect(() => {
      if (isEditing && inputRef.current) {
        if (inputRef.current.textContent !== title) {
          inputRef.current.textContent = title;
        }
        // Auto-focus the input when entering edit mode
        inputRef.current.focus();

        window.requestAnimationFrame(() => {
          if (!inputRef.current) {
            return;
          }

          const selection =
            inputRef.current.ownerDocument.defaultView?.getSelection?.();

          if (!selection) {
            return;
          }

          let range = null;
          const clickPoint = clickPointRef.current;

          if (clickPoint) {
            range = getCaretRangeFromPoint(clickPoint.x, clickPoint.y);
          }

          if (!range || !inputRef.current.contains(range.startContainer)) {
            range = document.createRange();
            range.selectNodeContents(inputRef.current);
            range.collapse(false);
          }

          selection.removeAllRanges();
          selection.addRange(range);
          clickPointRef.current = null;
        });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [getCaretRangeFromPoint, isEditing]);

    const handleEditMouseDown = (event) => {
      if (isEditing || event.button !== 0) {
        return;
      }

      clickPointRef.current = {
        x: event.clientX,
        y: event.clientY,
      };
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onSave();
        e.currentTarget.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };

    return (
      // eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/heading-has-content
      <h3
        key={isEditing ? 'issue-title-edit' : 'issue-title-view'}
        className="alpaca-issue-title"
        contentEditable={isEditing}
        suppressContentEditableWarning={isEditing}
        ref={isEditing ? inputRef : undefined}
        role={isEditing ? 'textbox' : 'button'}
        tabIndex={0}
        onMouseDown={!isEditing ? handleEditMouseDown : undefined}
        onClick={!isEditing ? onEditStart : undefined}
        onKeyDown={
          !isEditing ? (e) => e.key === 'Enter' && onEditStart() : handleKeyDown
        }
        onInput={
          isEditing ? (e) => onChange(e.currentTarget.textContent) : undefined
        }
        onBlur={isEditing ? onSave : undefined}
        aria-label="Issue title"
        data-placeholder={placeholder}
      >
        {!isEditing &&
          splitTextForHighlight(title, highlightQuery).map((part, index) => {
            if (!part || !part.text) {
              return null;
            }

            if (!part.isMatch) {
              return part.text;
            }

            return (
              <mark
                key={`${part.text}-${index}`}
                className="alpaca-inline-search-highlight"
              >
                {part.text}
              </mark>
            );
          })}
      </h3>
    );
  },
  (prev, next) =>
    prev.isEditing === next.isEditing &&
    prev.title === next.title &&
    prev.highlightQuery === next.highlightQuery,
);

const SubissueAssigneeControl = memo(
  ({ assignees, allUsers, allUserObjects, onChange, isDraft, isLoading }) => {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef(null);
    const hasAssignees = assignees.length > 0;
    const previewUsers = assignees
      .map((assigneeValue) =>
        allUserObjects.find(
          (userObject) =>
            userObject.name === assigneeValue ||
            userObject.slug === assigneeValue,
        ),
      )
      .filter(Boolean);
    const assigneeText = assignees.join(', ');

    const openPopover = (event) => {
      event.stopPropagation();
      setIsOpen(true);
    };

    useEffect(() => {
      if (!isOpen) {
        return undefined;
      }

      const handlePointerDown = (event) => {
        const target = event.target;
        const isInsideTrigger = containerRef.current?.contains(target);
        const isInsidePopover = Boolean(
          target?.closest?.('.alpaca-subissues-assignee-popover'),
        );

        if (!isInsideTrigger && !isInsidePopover) {
          setIsOpen(false);
        }
      };

      const handleEscape = (event) => {
        if (event.key === 'Escape') {
          setIsOpen(false);
        }
      };

      document.addEventListener('mousedown', handlePointerDown, true);
      document.addEventListener('keydown', handleEscape, true);

      return () => {
        document.removeEventListener('mousedown', handlePointerDown, true);
        document.removeEventListener('keydown', handleEscape, true);
      };
    }, [isOpen]);

    useEffect(() => {
      if (!isOpen) {
        return undefined;
      }

      let animationFrameId = null;
      const focusInput = () => {
        const input = document.querySelector(
          '.alpaca-subissues-assignee-popover .components-form-token-field__input',
        );
        if (input && typeof input.focus === 'function') {
          input.focus();
        }
      };

      animationFrameId = window.requestAnimationFrame(focusInput);

      return () => {
        if (animationFrameId) {
          window.cancelAnimationFrame(animationFrameId);
        }
      };
    }, [isOpen]);

    return (
      <div className="alpaca-subissues-assignee" ref={containerRef}>
        {hasAssignees ? (
          <button
            type="button"
            className="alpaca-subissues-assignee-preview"
            title={assigneeText}
            aria-label={__('Edit assignees', 'alpaca-issue-tracker')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={openPopover}
          >
            {previewUsers.length > 0 ? (
              previewUsers.map((userObject) => (
                <img
                  key={userObject.id}
                  src={userObject.avatar}
                  alt={userObject.name}
                />
              ))
            ) : (
              <span className="alpaca-subissues-assignee-fallback dashicons dashicons-admin-users"></span>
            )}
          </button>
        ) : (
          <Button
            icon={<span className="alpaca-icon-assign"></span>}
            label={__('Assign', 'alpaca-issue-tracker')}
            showTooltip
            tooltipPosition="top"
            onMouseDown={(event) => event.preventDefault()}
            onClick={openPopover}
            disabled={isDraft}
          />
        )}

        {isOpen && containerRef.current && (
          <Popover
            anchor={containerRef.current}
            placement="bottom-end"
            onClose={() => setIsOpen(false)}
            className="alpaca-subissues-assignee-popover"
            focusOnMount={false}
          >
            <div className="alpaca-subissues-assignee-popover-content">
              <AssigneeSelector
                assignees={assignees}
                allUsers={allUsers}
                allUserObjects={allUserObjects}
                onChange={onChange}
                isLoading={isLoading}
              />
            </div>
          </Popover>
        )}
      </div>
    );
  },
);

const SubissueTitleField = memo(
  ({
    value,
    placeholder,
    disabled,
    autoFocusOnMount,
    focusFromPointer,
    onChange,
    onFocus,
    onBlur,
    onKeyDown,
  }) => {
    const textareaRef = useRef(null);
    useAutoExpandTextarea(textareaRef, value, true);

    useEffect(() => {
      if (!autoFocusOnMount || !textareaRef.current) {
        return undefined;
      }

      const focusTextarea = () => {
        if (
          textareaRef.current &&
          typeof textareaRef.current.focus === 'function'
        ) {
          if (focusFromPointer) {
            textareaRef.current.setAttribute('data-pointer-focused', 'true');
          }
          textareaRef.current.focus();
        }
      };

      const animationFrameId = window.requestAnimationFrame(focusTextarea);
      return () => {
        window.cancelAnimationFrame(animationFrameId);
      };
    }, [autoFocusOnMount, focusFromPointer]);

    return (
      <TextareaControl
        className="alpaca-subissues-text-control"
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        onFocus={onFocus}
        onPointerDown={(event) => {
          event.currentTarget.setAttribute('data-pointer-focused', 'true');
        }}
        onBlur={(event) => {
          event.currentTarget.removeAttribute('data-pointer-focused');
          if (onBlur) {
            onBlur(event);
          }
        }}
        onKeyDown={onKeyDown}
        disabled={disabled}
        rows={1}
        ref={textareaRef}
        __nextHasNoMarginBottom
      />
    );
  },
);

/**
 * Normalize one subissue object from API or local draft state.
 *
 * @param {Object} subissue Raw subissue object.
 * @return {Object} Normalized subissue object.
 */
const normalizeSubissue = (subissue) => {
  const assignees = Array.isArray(subissue?.assignees)
    ? subissue.assignees
    : [];
  const status = Array.isArray(subissue?.status) ? subissue.status : [];
  const isCompletedValue = subissue?.is_completed ?? subissue?.isCompleted;
  const normalizedTitle = subissue?.title || subissue?.content || '';

  return {
    id: subissue?.id,
    slug: subissue?.slug || '',
    title: normalizedTitle,
    originalTitle: subissue?.originalTitle ?? normalizedTitle,
    postParent: Number(subissue?.post_parent || subissue?.postParent || 0),
    isCompleted:
      isCompletedValue === true ||
      isCompletedValue === 1 ||
      isCompletedValue === '1',
    assignees,
    status,
    isDraft: Boolean(subissue?.isDraft),
    isEditing: Boolean(subissue?.isEditing),
    showAssignControl: Boolean(subissue?.showAssignControl),
  };
};

/**
 * Build a draft subissue object.
 *
 * @param {boolean} focusFromPointer Whether a pointer opened the draft.
 * @return {Object} Draft subissue.
 */
const createDraftSubissue = (focusFromPointer = false) => ({
  id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  title: '',
  originalTitle: '',
  postParent: 0,
  isCompleted: false,
  assignees: [],
  status: [],
  isDraft: true,
  isEditing: true,
  showAssignControl: false,
  focusFromPointer,
});

/**
 * Resolve a user object by name or slug.
 *
 * @param {Array}  users      Available user objects.
 * @param {string} identifier User name or slug.
 * @return {Object|undefined} Matched user object.
 */
const findUserByNameOrSlug = (users, identifier) =>
  users.find(
    (userObject) =>
      userObject.name === identifier || userObject.slug === identifier,
  );

/**
 * Best-effort cleanup for attachments uploaded before an initial comment fails.
 *
 * @param {Array}  attachments Uploaded attachment objects.
 * @param {number} issueId     Issue ID the attachments belong to.
 */
const cleanupUploadedIssueAttachments = async (attachments, issueId) => {
  const attachmentUrls = Array.isArray(attachments)
    ? attachments.map((attachment) => attachment?.url).filter(Boolean)
    : [];

  if (attachmentUrls.length === 0) {
    return;
  }

  const cleanupResults = await Promise.allSettled(
    attachmentUrls.map((url) => deleteIssueAttachment(url, issueId)),
  );
  const cleanupFailures = cleanupResults.filter(
    (result) => result.status === 'rejected',
  );

  if (cleanupFailures.length > 0) {
    console.error('Failed to clean up issue attachments:', cleanupFailures);
  }
};

// ----- Main Component -----
const AlpacaIssue = ({
  issueId,
  isCreating,
  initialStatusId = null,
  isOpen,
  activeSearchQuery = '',
  searchScopeIssueIds = [],
  onClose,
  onDelete,
  canDeleteIssues = false,
  onAssigneesChange,
  onDeadlineChange,
  onStatusChange,
  onIssueTitleChange,
  onIssueCreated,
  onLabelsChange,
}) => {
  const {
    issueDetails,
    setIssueDetails,
    isLoadingDetails,
    error,
    refetchData,
  } = useIssueData(isCreating ? null : issueId, isOpen);

  const { allUsers, allUserObjects, userMap } = useUserManagement();
  const { loadingStates, setLoading } = useLoadingStates();
  const {
    isWatched,
    toggleWatch,
    loading: isWatchlistLoading,
  } = useWatchlist();

  const [assignees, setAssignees] = useState([]);
  const [allLabels, setAllLabels] = useState([]);
  const [selectedLabelIds, setSelectedLabelIds] = useState([]);
  const [deadline, setDeadline] = useState(null);
  const [isHighPriority, setIsHighPriority] = useState(false);
  const [allStatuses, setAllStatuses] = useState([]);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editedTitle, setEditedTitle] = useState('');
  const [subissues, setSubissues] = useState([]);
  const [initializedChecklist, setInitializedChecklist] = useState(null);
  const [isChecklistExpanded, setIsChecklistExpanded] = useState(false);
  const [commentRefreshKey] = useState(0);
  const [snackbars, setSnackbars] = useState([]);
  const [issueComment, setIssueComment] = useState('');
  const [createdIssueRetry, setCreatedIssueRetry] = useState(null);
  const issueCommentRef = useRef(null);
  const pendingSubissueSavesRef = useRef(new Set());
  const issueCreationCallbacksRef = useRef(new Set());
  const snackbarTimersRef = useRef({});
  const snackbarCloseTimersRef = useRef({});
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [selectedIssueTab, setSelectedIssueTab] = useState('comments');
  const [issueTabPanelMountKey, setIssueTabPanelMountKey] = useState(0);

  const registerAfterIssueCreated = useCallback((callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('Issue creation callback must be a function.');
    }

    issueCreationCallbacksRef.current.add(callback);

    return () => {
      issueCreationCallbacksRef.current.delete(callback);
    };
  }, []);

  useAutoExpandTextarea(issueCommentRef, issueComment, isCreating);

  const isIssueWatched = !isCreating && issueId && isWatched(issueId);

  const handleWatchToggle = useCallback(
    (event) => {
      event.stopPropagation();
      if (isCreating || !issueId) {
        return;
      }
      toggleWatch(issueId);
    },
    [isCreating, issueId, toggleWatch],
  );

  const dismissSnackbar = useCallback((id) => {
    setSnackbars((prev) =>
      prev.map((snackbar) =>
        snackbar.id === id ? { ...snackbar, isClosing: true } : snackbar,
      ),
    );

    if (snackbarCloseTimersRef.current[id]) {
      clearTimeout(snackbarCloseTimersRef.current[id]);
    }

    snackbarCloseTimersRef.current[id] = setTimeout(() => {
      setSnackbars((prev) => prev.filter((snackbar) => snackbar.id !== id));
      delete snackbarCloseTimersRef.current[id];
    }, 300);

    if (snackbarTimersRef.current[id]) {
      clearTimeout(snackbarTimersRef.current[id]);
      delete snackbarTimersRef.current[id];
    }
  }, []);

  const showNotification = useCallback(
    (message, type = 'error') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setSnackbars((prev) => [
        ...prev,
        { id, message, type, isClosing: false },
      ]);

      snackbarTimersRef.current[id] = setTimeout(
        () => dismissSnackbar(id),
        5000,
      );
    },
    [dismissSnackbar],
  );

  const copyTextToClipboard = useCallback(
    async (text, successMessage, errorMessage) => {
      if (!text) {
        return false;
      }

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.setAttribute('readonly', '');
          textarea.style.position = 'fixed';
          textarea.style.top = '-9999px';
          document.body.appendChild(textarea);
          textarea.select();

          let copied = false;

          try {
            copied = document.execCommand('copy');
          } finally {
            document.body.removeChild(textarea);
          }

          if (!copied) {
            throw new Error('Copy command failed');
          }
        }

        showNotification(successMessage, 'success');
        return true;
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Clipboard copy failed:', err);
        showNotification(errorMessage, 'error');
        return false;
      }
    },
    [showNotification],
  );

  useEffect(
    () => () => {
      Object.values(snackbarTimersRef.current).forEach(clearTimeout);
      Object.values(snackbarCloseTimersRef.current).forEach(clearTimeout);
    },
    [],
  );

  // Fetch statuses
  useEffect(() => {
    fetchStatuses()
      .then(setAllStatuses)
      .catch(() =>
        showNotification(
          __('Failed to load statuses.', 'alpaca-issue-tracker'),
          'error',
        ),
      );
  }, [showNotification]);

  useEffect(() => {
    fetchLabels()
      .then((labels) => setAllLabels(Array.isArray(labels) ? labels : []))
      .catch(() =>
        showNotification(
          __('Failed to load labels.', 'alpaca-issue-tracker'),
          'error',
        ),
      );
  }, [showNotification]);

  // After the Fix With AI activity/changes, refresh the AI Log tab content.
  useEffect(() => {
    if (!issueId || isCreating) {
      return undefined;
    }

    const refreshAfterAgenticChange = async ({ issueId: changedId }) => {
      if (String(changedId) !== String(issueId)) {
        return;
      }

      try {
        const [issueData, labels] = await Promise.all([
          fetchIssue(issueId),
          fetchLabels(),
        ]);
        setIssueDetails(issueData);
        if (Array.isArray(labels)) {
          setAllLabels(labels);
        }
        if (
          typeof onLabelsChange === 'function' &&
          Array.isArray(issueData?.taxonomies?.alpaca_label)
        ) {
          onLabelsChange(issueId, issueData.taxonomies.alpaca_label);
        }
      } catch (err) {
        refetchData();
      }
    };

    wp.hooks.addAction(
      'alpaca.agentic.changed',
      'alpaca/agentic-history',
      refreshAfterAgenticChange,
    );

    return () => {
      wp.hooks.removeAction('alpaca.agentic.changed', 'alpaca/agentic-history');
    };
  }, [issueId, isCreating, onLabelsChange, refetchData, setIssueDetails]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setSelectedIssueTab('comments');
    setIssueTabPanelMountKey(0);
    setIsChecklistExpanded(false);
  }, [issueId, isOpen]);

  const getAssigneeNamesFromIssue = useCallback(
    (details) => {
      if (
        !details ||
        !details.taxonomies ||
        !Array.isArray(details.taxonomies.alpaca_assignee)
      ) {
        return [];
      }

      return details.taxonomies.alpaca_assignee.map((term) => {
        const userObject = allUserObjects.find(
          (user) => user.slug === term.slug,
        );
        if (userObject) {
          return userObject.name;
        }

        return term.name;
      });
    },
    [allUserObjects],
  );

  const getLabelIdsFromIssue = useCallback((details) => {
    if (
      !details ||
      !details.taxonomies ||
      !Array.isArray(details.taxonomies.alpaca_label)
    ) {
      return [];
    }

    return details.taxonomies.alpaca_label
      .map((term) => Number(term.term_id))
      .filter((value) => value > 0);
  }, []);

  useEffect(() => {
    if (isOpen && isCreating) {
      setIsEditingTitle(true);
      setEditedTitle('');
      setAssignees([]);
      setSelectedLabelIds([]);
      setDeadline(null);
      setIsHighPriority(false);
      setSubissues([]);
      setIssueComment('');
      setCreatedIssueRetry(null);
    }

    // Cleanup: reset form state when modal closes in create mode
    if (!isOpen && isCreating) {
      setEditedTitle('');
      setAssignees([]);
      setSelectedLabelIds([]);
      setDeadline(null);
      setIsHighPriority(false);
      setIsEditingTitle(false);
      setSubissues([]);
      setIssueComment('');
      setCreatedIssueRetry(null);
    }
  }, [isOpen, isCreating]);

  // Initialize issue data
  useEffect(() => {
    if (isCreating || !issueDetails || !issueDetails.success) {
      return;
    }

    setDeadline(
      issueDetails.meta.alpaca_deadline || issueDetails.meta.deadline || null,
    );
    setIsHighPriority(
      issueDetails.meta.alpaca_high_priority === '1' ||
        issueDetails.meta.alpaca_high_priority === 1 ||
        issueDetails.meta.alpaca_high_priority === true,
    );
    setAssignees(getAssigneeNamesFromIssue(issueDetails));
    setSelectedLabelIds(getLabelIdsFromIssue(issueDetails));
    setEditedTitle(decodeEntities(issueDetails.post_data.post_content));
  }, [
    getAssigneeNamesFromIssue,
    getLabelIdsFromIssue,
    isCreating,
    issueDetails,
  ]);

  const loadedIssueId = issueDetails?.success ? issueDetails.post_id : null;
  const loadedSubissues = issueDetails?.subissues;

  // Refresh the checklist from the server payload, not from local issue edits.
  useEffect(() => {
    if (isCreating || !loadedIssueId) {
      return;
    }

    setSubissues(
      Array.isArray(loadedSubissues)
        ? loadedSubissues.map(normalizeSubissue)
        : [],
    );
    setInitializedChecklist({
      issueId: loadedIssueId,
      source: loadedSubissues,
    });
  }, [isCreating, loadedIssueId, loadedSubissues]);

  // Keep the board's count until the current checklist is initialized.
  useEffect(() => {
    if (
      isCreating ||
      !loadedIssueId ||
      String(loadedIssueId) !== String(issueId) ||
      initializedChecklist?.issueId !== loadedIssueId ||
      initializedChecklist.source !== loadedSubissues
    ) {
      return;
    }

    const savedSubissues = subissues.filter(
      (subissue) => !subissue?.isDraft && subissue?.id,
    );
    const completedSubissues = savedSubissues.filter(
      (subissue) => subissue?.isCompleted,
    );

    wp.hooks.doAction('alpaca.subissueProgressChanged', {
      issueId,
      progress: {
        total: savedSubissues.length,
        completed: completedSubissues.length,
      },
    });
  }, [
    initializedChecklist,
    isCreating,
    issueId,
    loadedIssueId,
    loadedSubissues,
    subissues,
  ]);

  // Update assignees API call
  const updateAssignees = useCallback(
    async (
      updatedIssueId,
      slugs,
      newAssignees,
      added,
      removed,
      hookIssue = null,
    ) => {
      const issueForHooks = hookIssue || issueDetails || { id: updatedIssueId };

      setLoading('assignees', true);
      try {
        await updateIssue(updatedIssueId, {
          taxonomies: { alpaca_assignee: slugs },
        });

        if (typeof onAssigneesChange === 'function') {
          const selectedAssignees = allUserObjects.filter(
            (u) =>
              newAssignees.includes(u.name) || newAssignees.includes(u.slug),
          );
          onAssigneesChange(updatedIssueId, selectedAssignees);
        }

        added.forEach((name) => {
          const user = findUserByNameOrSlug(allUserObjects, name);
          wp.hooks.doAction(
            'alpaca.assigneeChanged',
            issueForHooks,
            user,
            true,
          );
        });
        removed.forEach((name) => {
          const user = findUserByNameOrSlug(allUserObjects, name);
          wp.hooks.doAction(
            'alpaca.assigneeChanged',
            issueForHooks,
            user,
            false,
          );
        });
      } catch (err) {
        console.error(err);
        showNotification(
          __('Failed to update assignees.', 'alpaca-issue-tracker'),
          'error',
        );
      } finally {
        setLoading('assignees', false);
      }
    },
    [
      allUserObjects,
      issueDetails,
      onAssigneesChange,
      setLoading,
      showNotification,
    ],
  );

  const handlePriorityChange = useCallback(
    async (newValue) => {
      setIsHighPriority(newValue);

      if (isCreating) {
        return;
      }

      setLoading('priority', true);

      try {
        await updateIssue(issueId, {
          meta: {
            // eslint-disable-next-line camelcase
            alpaca_high_priority: newValue ? 1 : 0,
          },
        });

        wp.hooks.doAction('alpaca.issueUpdated', issueId);
        wp.hooks.doAction('alpaca.priorityUpdated', {
          issueId,
          isHighPriority: newValue,
          issue: issueDetails,
        });
      } catch (err) {
        console.error(err);
        showNotification(
          __('Failed to update priority.', 'alpaca-issue-tracker'),
          'error',
        );
        setIsHighPriority(!newValue);
      } finally {
        setLoading('priority', false);
      }
    },
    [isCreating, issueId, issueDetails, setLoading, showNotification],
  );

  // Event handlers
  const handleAssigneeChange = useCallback(
    (newAssignees) => {
      setAssignees(newAssignees);

      if (isCreating) {
        return;
      }

      const oldAssignees = [...assignees];
      const { added, removed } = processAssigneeChanges(
        oldAssignees,
        newAssignees,
      );

      const slugs = newAssignees.map((a) => userMap[a] || a);
      updateAssignees(issueId, slugs, newAssignees, added, removed);
    },
    [isCreating, assignees, issueId, updateAssignees, userMap],
  );

  const handleLabelChange = useCallback(
    async (newSelectedIds) => {
      const normalizedIds = newSelectedIds
        .map((termId) => Number(termId))
        .filter((termId) => termId > 0);
      setSelectedLabelIds(normalizedIds);

      if (isCreating) {
        return;
      }

      setLoading('labels', true);
      try {
        await updateIssue(issueId, {
          taxonomies: { alpaca_label: normalizedIds },
        });
        if (typeof onLabelsChange === 'function') {
          const selectedLabels = allLabels.filter((label) =>
            normalizedIds.includes(Number(label.term_id)),
          );
          onLabelsChange(issueId, selectedLabels);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(err);
        showNotification(
          __('Failed to update labels.', 'alpaca-issue-tracker'),
          'error',
        );
      } finally {
        setLoading('labels', false);
      }
    },
    [
      allLabels,
      isCreating,
      issueId,
      onLabelsChange,
      setLoading,
      showNotification,
    ],
  );

  // Deadline handlers
  const handleDeadlineChange = useCallback(
    (newDate) => {
      setDeadline(newDate);

      if (isCreating) {
        return;
      }

      const oldDeadline = deadline;
      setLoading('deadline', true);
      updateIssue(issueId, { meta: { deadline: newDate } })
        .then(() => {
          onDeadlineChange?.(issueId, newDate);

          if (newDate !== oldDeadline) {
            let changeType = 'changed';
            if (!oldDeadline) {
              changeType = 'added';
            } else if (!newDate) {
              changeType = 'deleted';
            }

            wp.hooks.doAction('alpaca.deadlineUpdated', {
              issueId,
              changeType,
              newDeadline: newDate,
              oldDeadline,
              issue: issueDetails,
            });
          }
        })
        .finally(() => setLoading('deadline', false));
    },
    [isCreating, issueId, onDeadlineChange, setLoading, deadline, issueDetails],
  );

  const handleDeadlineClear = useCallback(() => {
    handleDeadlineChange(null);
  }, [handleDeadlineChange]);

  // Status progression
  const handleProgressIssue = useCallback(async () => {
    if (!issueDetails || !allStatuses.length) return;
    const currentStatus = issueDetails.taxonomies?.alpaca_status?.[0];
    if (!currentStatus) return;

    const currentIndex = allStatuses.findIndex(
      (s) => s.term_id === currentStatus.term_id,
    );
    if (currentIndex === -1 || currentIndex === allStatuses.length - 1) return;

    const nextStatus = allStatuses[currentIndex + 1];
    setLoading('status', true);
    try {
      await updateIssue(issueId, {
        taxonomies: {
          // eslint-disable-next-line camelcase
          alpaca_status: [nextStatus.term_id],
        },
      });
      setIssueDetails((prev) => ({
        ...prev,
        taxonomies: {
          ...prev.taxonomies,
          // eslint-disable-next-line camelcase
          alpaca_status: [nextStatus],
        },
      }));
      onStatusChange?.(issueId, nextStatus, currentStatus, issueDetails);
    } catch (err) {
      showNotification(
        __('Failed to progress issue status.', 'alpaca-issue-tracker'),
        'error',
      );
    } finally {
      setLoading('status', false);
    }
  }, [
    allStatuses,
    issueDetails,
    issueId,
    onStatusChange,
    setIssueDetails,
    setLoading,
    showNotification,
  ]);

  // Title editing
  const handleTitleSave = useCallback(async () => {
    if (isCreating) {
      if (editedTitle && editedTitle.trim()) {
        setIsEditingTitle(false);
      }
      return;
    }

    if (editedTitle === decodeEntities(issueDetails.post_data.post_content)) {
      setIsEditingTitle(false);
      return;
    }
    setLoading('title', true);
    try {
      await updateIssue(issueId, { content: editedTitle, title: editedTitle });
      setIssueDetails((prev) => ({
        ...prev,
        post_data: {
          ...prev.post_data,
          post_content: editedTitle,
          post_title: editedTitle,
        },
      }));
      onIssueTitleChange?.(issueId, editedTitle);
    } catch {
      showNotification(
        __('Failed to update issue title.', 'alpaca-issue-tracker'),
        'error',
      );
    } finally {
      setLoading('title', false);
      setIsEditingTitle(false);
    }
  }, [
    isCreating,
    editedTitle,
    issueDetails,
    issueId,
    onIssueTitleChange,
    setIssueDetails,
    setLoading,
    showNotification,
  ]);

  const handleTitleCancel = useCallback(() => {
    if (isCreating) {
      onClose();
      return;
    }

    setIsEditingTitle(false);
    if (issueDetails?.success) {
      setEditedTitle(decodeEntities(issueDetails.post_data.post_content));
    }
  }, [issueDetails, isCreating, onClose]);

  const handleCreateIssue = useCallback(
    async (commentText = '', attachments = []) => {
      const retryIssue = createdIssueRetry;

      if (
        !isCreating ||
        (!retryIssue && (!editedTitle || !editedTitle.trim()))
      ) {
        return false;
      }

      // Keep the submission's callback queue stable across form re-renders.
      const pendingCallbacks = [
        ...(retryIssue?.pendingCallbacks ?? issueCreationCallbacksRef.current),
      ];

      setLoading('title', true);

      try {
        const normalizedCommentText =
          typeof commentText === 'string' ? commentText.trim() : '';
        const normalizedAttachments = Array.isArray(attachments)
          ? attachments
          : [];
        let commentAlreadyCreated = false;
        let response;
        let newIssueId;
        let issuePostDate;
        let issueLastActivity;
        let issueCommentCount;
        let issueCommentCountByAgent;
        let createdIssueLabels;
        let createdIssueTitle;
        let createdIssueDeadline;
        let createdIssueIsHighPriority;

        if (retryIssue) {
          response = {
            issue: retryIssue.issue,
            statusId: retryIssue.statusId,
          };
          newIssueId = retryIssue.id;
          issuePostDate = retryIssue.postDate || new Date().toISOString();
          issueLastActivity = retryIssue.lastActivity || issuePostDate;
          issueCommentCount = Number(retryIssue.commentCount) || 0;
          issueCommentCountByAgent = retryIssue.commentCountByAgent || null;
          createdIssueLabels = retryIssue.labels || [];
          createdIssueTitle = retryIssue.title || editedTitle;
          createdIssueDeadline = retryIssue.deadline || null;
          createdIssueIsHighPriority = Boolean(retryIssue.isHighPriority);
        } else {
          const payload = {
            userinput: {
              feedback: editedTitle,
              includeContext: false, // Board issues don't need browser context
              isHighPriority,
            },
            client: {},
            errors: [],
            screenshot: '',
          };

          response = await createIssue(payload);

          if (!response || !response.issue) {
            return false;
          }

          newIssueId = response.issue.id;
          issuePostDate =
            response.issue.post_date ||
            response.issue.post_date_gmt ||
            new Date().toISOString();
          issueLastActivity = issuePostDate;
          issueCommentCount = 0;
          issueCommentCountByAgent = null;
          createdIssueLabels = [];
          createdIssueTitle = editedTitle;
          createdIssueDeadline = deadline || null;
          createdIssueIsHighPriority = isHighPriority;

          // If an initial status was requested, move the issue to it now.
          if (
            initialStatusId &&
            String(initialStatusId) !== String(response.statusId)
          ) {
            try {
              await updateIssue(newIssueId, {
                taxonomies: {
                  // eslint-disable-next-line camelcase
                  alpaca_status: [Number(initialStatusId)],
                },
              });
              response = { ...response, statusId: Number(initialStatusId) };
            } catch (err) {
              console.error('Failed to set initial column status:', err);
            }
          }

          if (deadline) {
            try {
              await updateIssue(newIssueId, { meta: { deadline } });
            } catch (err) {
              console.error('Failed to set deadline:', err);
            }
          }

          if (selectedLabelIds.length > 0) {
            try {
              await updateIssue(newIssueId, {
                taxonomies: { alpaca_label: selectedLabelIds },
              });
              createdIssueLabels = allLabels.filter((label) =>
                selectedLabelIds.includes(Number(label.term_id)),
              );
            } catch (err) {
              // eslint-disable-next-line no-console
              console.error('Failed to set labels:', err);
              showNotification(
                __(
                  'Issue created, but labels could not be saved.',
                  'alpaca-issue-tracker',
                ),
                'error',
              );
            }
          }
        }

        const retryState = {
          id: newIssueId,
          issue: response.issue,
          statusId: response.statusId,
          title: createdIssueTitle,
          postDate: issuePostDate,
          lastActivity: issueLastActivity,
          commentCount: issueCommentCount,
          commentCountByAgent: issueCommentCountByAgent,
          labels: createdIssueLabels,
          deadline: createdIssueDeadline,
          isHighPriority: createdIssueIsHighPriority,
          pendingCallbacks,
        };

        try {
          const createdIssue = {
            id: newIssueId,
            issue: response.issue,
            statusId: response.statusId,
          };

          while (pendingCallbacks.length > 0) {
            await pendingCallbacks[0](createdIssue);
            pendingCallbacks.shift();
          }
        } catch (err) {
          setCreatedIssueRetry({
            ...retryState,
            retryReason: 'details',
          });
          console.error('Failed to save additional issue details:', err);
          showNotification(
            __(
              'The issue was created, but additional details could not be saved. Retry to finish.',
              'alpaca-issue-tracker',
            ),
            'error',
          );
          return false;
        }

        if (normalizedCommentText || normalizedAttachments.length > 0) {
          const uploadedAttachments = [];

          try {
            const commentAttachments = [];

            for (const attachment of normalizedAttachments) {
              if (attachment?.localOnly && attachment?.file) {
                const uploadedAttachment = await uploadIssueAttachment(
                  attachment.file,
                  newIssueId,
                );

                uploadedAttachments.push(uploadedAttachment);
                commentAttachments.push(uploadedAttachment);
              } else {
                commentAttachments.push(attachment);
              }
            }

            const attachmentUrls = commentAttachments
              .map((attachment) => attachment?.url)
              .filter(Boolean);
            const commentTags = ['issue-created'];

            if (createdIssueIsHighPriority) {
              commentTags.push('high-priority');
            }

            const createdComment = await postComment(
              newIssueId,
              normalizedCommentText || createdIssueTitle.trim(),
              commentTags,
              {
                authorUserAgent: 'create',
                meta: {
                  ...(attachmentUrls.length > 0
                    ? { alpacaCommentAttachments: attachmentUrls }
                    : {}),
                },
              },
            );

            if (!createdComment) {
              throw new Error(
                __('Failed to create issue comment.', 'alpaca-issue-tracker'),
              );
            }

            try {
              await postIssueMentionAuditComments({
                content: normalizedCommentText || createdIssueTitle.trim(),
                sourceIssue: {
                  id: newIssueId,
                  slug: response.issue?.slug || response.issue?.post_name || '',
                  title: createdIssueTitle,
                },
              });
            } catch (auditError) {
              console.error(
                'Failed to create issue mention audit comments:',
                auditError,
              );
            }

            commentAlreadyCreated = true;

            try {
              const commentCountResponse =
                await fetchIssueCommentCount(newIssueId);

              if (commentCountResponse) {
                issueLastActivity =
                  commentCountResponse.last_activity || issueLastActivity;
                issueCommentCount =
                  Number(commentCountResponse.comment_count) || 0;
                issueCommentCountByAgent =
                  commentCountResponse.comment_count_by_agent || null;
                retryState.lastActivity = issueLastActivity;
                retryState.commentCount = issueCommentCount;
                retryState.commentCountByAgent = issueCommentCountByAgent;
              }
            } catch (countError) {
              console.error(
                'Failed to refresh issue comment count:',
                countError,
              );
            }
          } catch (err) {
            await cleanupUploadedIssueAttachments(
              uploadedAttachments,
              newIssueId,
            );
            setCreatedIssueRetry({
              ...retryState,
              retryReason: 'comment',
            });
            console.error('Failed to create issue comment:', err);
            showNotification(
              retryIssue
                ? __(
                    'Comment could not be saved. Please try again.',
                    'alpaca-issue-tracker',
                  )
                : __(
                    'Issue created, but comment could not be saved.',
                    'alpaca-issue-tracker',
                  ),
              'error',
            );
            return false;
          }
        }

        wp.hooks.doAction(
          'alpaca.issueSubmitted',
          response.issue,
          response.statusId,
          createdIssueIsHighPriority,
          {
            feedback: normalizedCommentText || createdIssueTitle,
            screenshotUrl: '',
            skipBoardInsert: true,
            commentAlreadyCreated,
          },
        );

        const createdIssueData = {
          id: newIssueId,
          slug: response.issue.slug || response.issue.post_name || '',
          title: createdIssueTitle,
          postDate: issuePostDate,
          lastActivity: issueLastActivity,
          commentCount: issueCommentCount,
          commentCountByAgent: issueCommentCountByAgent,
          assignees: assignees || [],
          labels: createdIssueLabels,
          meta: response.issue.meta,
          deadline: createdIssueDeadline,
          isHighPriority: createdIssueIsHighPriority,
          statusId: response.statusId,
        };
        const createdIssueHook = {
          ...(response.issue && typeof response.issue === 'object'
            ? response.issue
            : {}),
          id: newIssueId,
          slug: createdIssueData.slug,
          title: createdIssueTitle,
          post_title: createdIssueTitle,
        };

        if (onIssueCreated) {
          onIssueCreated(createdIssueData);
        }

        if (
          typeof onLabelsChange === 'function' &&
          createdIssueLabels.length > 0
        ) {
          onLabelsChange(newIssueId, createdIssueLabels);
        }

        if (createdIssueIsHighPriority) {
          wp.hooks.doAction('alpaca.priorityUpdated', {
            issueId: newIssueId,
            isHighPriority: true,
            issue: createdIssueHook,
          });
        }

        if (assignees && assignees.length > 0) {
          try {
            const slugs = assignees.map((a) => userMap[a] || a);
            await updateAssignees(
              newIssueId,
              slugs,
              assignees,
              assignees,
              [],
              createdIssueHook,
            );
          } catch (err) {
            console.error('Failed to set assignees:', err);
          }
        }

        setEditedTitle('');
        setAssignees([]);
        setSelectedLabelIds([]);
        setDeadline(null);
        setIsHighPriority(false);
        setIssueComment('');
        setCreatedIssueRetry(null);

        return true;
      } catch (err) {
        console.error(err);
        showNotification(
          retryIssue
            ? __('Failed to retry comment.', 'alpaca-issue-tracker')
            : __('Failed to create issue.', 'alpaca-issue-tracker'),
          'error',
        );
        return false;
      } finally {
        setLoading('title', false);
      }
    },
    [
      isCreating,
      initialStatusId,
      editedTitle,
      isHighPriority,
      createdIssueRetry,
      setLoading,
      showNotification,
      onIssueCreated,
      onLabelsChange,
      deadline,
      assignees,
      allLabels,
      userMap,
      updateAssignees,
      selectedLabelIds,
    ],
  );

  const persistDraftSubissue = useCallback(
    async (subissueId) => {
      const draftSubissue = subissues.find(
        (item) => item.id === subissueId && item.isDraft,
      );
      if (!draftSubissue) {
        return null;
      }

      const trimmedTitle = draftSubissue.title.trim();
      if (!trimmedTitle) {
        return null;
      }

      if (pendingSubissueSavesRef.current.has(subissueId)) {
        return null;
      }

      pendingSubissueSavesRef.current.add(subissueId);
      setLoading(`subissue-${subissueId}`, true);
      try {
        const response = await createSubissue({
          // eslint-disable-next-line camelcase
          parent_id: issueId,
          content: trimmedTitle,
        });
        const createdSubissue = normalizeSubissue(response?.subissue || {});

        setSubissues((prev) =>
          prev.map((item) =>
            item.id === subissueId
              ? {
                  ...createdSubissue,
                  isDraft: false,
                  isEditing: false,
                }
              : item,
          ),
        );

        wp.hooks.doAction(
          'alpaca.subissueCreated',
          issueDetails,
          createdSubissue,
        );

        return createdSubissue;
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Error creating subissue:', err);
        showNotification(
          __('Failed to create subissue.', 'alpaca-issue-tracker'),
          'error',
        );
        return null;
      } finally {
        pendingSubissueSavesRef.current.delete(subissueId);
        setLoading(`subissue-${subissueId}`, false);
      }
    },
    [issueDetails, issueId, setLoading, showNotification, subissues],
  );

  const handleAddSubissueDraft = useCallback((focusFromPointer) => {
    setSubissues((prev) =>
      prev.some((subissue) => subissue.isDraft)
        ? prev
        : [...prev, createDraftSubissue(focusFromPointer)],
    );
  }, []);

  const handleSubissueDraftChange = useCallback((subissueId, newTitle) => {
    setSubissues((prev) =>
      prev.map((subissue) =>
        subissue.id === subissueId
          ? { ...subissue, title: newTitle }
          : subissue,
      ),
    );
  }, []);

  const handleSubissuePlaceholderChange = useCallback((newTitle) => {
    setSubissues((prev) => {
      const existingDraft = prev.find((subissue) => subissue.isDraft);

      if (existingDraft) {
        return prev.map((subissue) =>
          subissue.id === existingDraft.id
            ? { ...subissue, title: newTitle }
            : subissue,
        );
      }

      if (!newTitle) {
        return prev;
      }

      return [...prev, { ...createDraftSubissue(), title: newTitle }];
    });
  }, []);

  const handleSubissueTitleSave = useCallback(
    async (subissueId) => {
      const subissue = subissues.find((item) => item.id === subissueId);
      if (!subissue) {
        return;
      }

      const previousTitle =
        typeof subissue.originalTitle === 'string'
          ? subissue.originalTitle
          : subissue.title;
      const trimmedTitle = subissue.title.trim();

      if (!trimmedTitle) {
        if (subissue.isDraft) {
          setSubissues((prev) => prev.filter((item) => item.id !== subissueId));
        } else {
          setSubissues((prev) =>
            prev.map((item) =>
              item.id === subissueId
                ? {
                    ...item,
                    title: item.originalTitle || '',
                    isEditing: false,
                  }
                : item,
            ),
          );
        }
        return;
      }

      if (subissue.isDraft) {
        await persistDraftSubissue(subissueId);
        return;
      }

      const oldTitle =
        typeof previousTitle === 'string' ? previousTitle.trim() : '';
      setLoading(`subissue-${subissueId}`, true);
      try {
        await updateIssue(subissue.id, {
          title: trimmedTitle,
          content: trimmedTitle,
        });

        setSubissues((prev) =>
          prev.map((item) =>
            item.id === subissueId
              ? {
                  ...item,
                  title: trimmedTitle,
                  originalTitle: trimmedTitle,
                  isEditing: false,
                }
              : item,
          ),
        );

        if (oldTitle !== trimmedTitle) {
          wp.hooks.doAction(
            'alpaca.subissueTitleChanged',
            issueDetails,
            { ...subissue, title: trimmedTitle },
            oldTitle,
            trimmedTitle,
          );
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Error updating subissue title:', err);
        showNotification(
          __('Failed to update subissue title.', 'alpaca-issue-tracker'),
          'error',
        );
      } finally {
        setLoading(`subissue-${subissueId}`, false);
      }
    },
    [
      issueDetails,
      persistDraftSubissue,
      setLoading,
      showNotification,
      subissues,
    ],
  );

  const handleSubissueTitleCancel = useCallback((subissueId) => {
    setSubissues((prev) => {
      const subissue = prev.find((item) => item.id === subissueId);
      if (!subissue) {
        return prev;
      }
      if (subissue.isDraft) {
        return prev.filter((item) => item.id !== subissueId);
      }
      return prev.map((item) =>
        item.id === subissueId
          ? {
              ...item,
              title: item.originalTitle || '',
              isEditing: false,
            }
          : item,
      );
    });
  }, []);

  const handleSubissueToggleCompleted = useCallback(
    async (subissueId, isCompleted) => {
      const subissue = subissues.find((item) => item.id === subissueId);
      if (!subissue || subissue.isDraft) {
        return;
      }

      setSubissues((prev) =>
        prev.map((item) =>
          item.id === subissueId ? { ...item, isCompleted } : item,
        ),
      );
      setLoading(`subissue-complete-${subissueId}`, true);
      try {
        await updateIssue(subissue.id, {
          meta: {
            // eslint-disable-next-line camelcase
            subissue_completed: isCompleted ? 1 : 0,
          },
        });
        wp.hooks.doAction(
          'alpaca.subissueCompletionToggled',
          issueDetails,
          { ...subissue, isCompleted },
          isCompleted,
        );
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Error updating subissue completion:', err);
        setSubissues((prev) =>
          prev.map((item) =>
            item.id === subissueId
              ? { ...item, isCompleted: !isCompleted }
              : item,
          ),
        );
        showNotification(
          __('Failed to update subissue completion.', 'alpaca-issue-tracker'),
          'error',
        );
      } finally {
        setLoading(`subissue-complete-${subissueId}`, false);
      }
    },
    [issueDetails, setLoading, showNotification, subissues],
  );

  const handleSubissueAssigneeChange = useCallback(
    async (subissueId, newAssignees) => {
      const subissue = subissues.find((item) => item.id === subissueId);
      if (!subissue || subissue.isDraft) {
        return;
      }

      const oldAssignees = subissue.assignees.map((assignee) => assignee.name);
      const { added, removed } = processAssigneeChanges(
        oldAssignees,
        newAssignees,
      );
      const previousAssignees = (
        Array.isArray(subissue.assignees) ? subissue.assignees : []
      ).map((assignee) => ({ ...assignee }));

      const normalizedAssignees = newAssignees
        .map((nameOrSlug) =>
          allUserObjects.find(
            (userObject) =>
              userObject.name === nameOrSlug || userObject.slug === nameOrSlug,
          ),
        )
        .filter(Boolean)
        .map((userObject) => ({
          id: userObject.id,
          name: userObject.name,
          slug: userObject.slug,
        }));

      setSubissues((prev) =>
        prev.map((item) =>
          item.id === subissueId
            ? { ...item, assignees: normalizedAssignees }
            : item,
        ),
      );

      const slugs = newAssignees.map((name) => userMap[name] || name);
      setLoading(`subissue-assignees-${subissueId}`, true);
      try {
        await updateIssue(subissue.id, {
          taxonomies: { alpaca_assignee: slugs },
        });
        added.forEach((name) => {
          const user = allUserObjects.find((u) => u.name === name);
          wp.hooks.doAction(
            'alpaca.subissueAssigneeChanged',
            issueDetails,
            subissue,
            user,
            true,
          );
        });
        removed.forEach((name) => {
          const user = allUserObjects.find((u) => u.name === name);
          wp.hooks.doAction(
            'alpaca.subissueAssigneeChanged',
            issueDetails,
            subissue,
            user,
            false,
          );
        });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Error updating subissue assignees:', err);
        setSubissues((prev) =>
          prev.map((item) =>
            item.id === subissueId
              ? { ...item, assignees: previousAssignees }
              : item,
          ),
        );
        showNotification(
          __('Failed to update subissue assignees.', 'alpaca-issue-tracker'),
          'error',
        );
      } finally {
        setLoading(`subissue-assignees-${subissueId}`, false);
      }
    },
    [
      allUserObjects,
      issueDetails,
      setLoading,
      showNotification,
      subissues,
      userMap,
    ],
  );

  const handleSubissuePromote = useCallback(
    async (subissueId) => {
      const subissue = subissues.find((item) => item.id === subissueId);
      if (!subissue || subissue.isDraft) {
        return;
      }

      const parentStatusId =
        issueDetails?.taxonomies?.alpaca_status?.[0]?.term_id;
      const payload = {
        // eslint-disable-next-line camelcase
        post_parent: 0,
      };

      if (parentStatusId) {
        payload.taxonomies = {
          // eslint-disable-next-line camelcase
          alpaca_status: [parentStatusId],
        };
      }

      setLoading(`subissue-promote-${subissueId}`, true);
      try {
        const optimisticSlug = subissue.slug || '';
        const promotedAssignees = (subissue.assignees || [])
          .map((assignee) =>
            allUserObjects.find(
              (userObject) =>
                userObject.id === assignee.id ||
                userObject.slug === assignee.slug ||
                userObject.name === assignee.name,
            ),
          )
          .filter(Boolean)
          .map((userObject) => ({
            id: userObject.id,
            slug: userObject.slug,
            name: userObject.name,
            displayName: userObject.name,
            avatar: userObject.avatar,
          }));

        if (parentStatusId) {
          wp.hooks.doAction(
            'alpaca.issueInserted',
            {
              id: subissue.id,
              slug: optimisticSlug,
              title: subissue.title,
              // eslint-disable-next-line camelcase
              post_date: new Date().toISOString(),
              assignees: promotedAssignees,
              comment_count: 0,
              meta: {},
            },
            parentStatusId,
          );
        }

        const promoteResponse = await updateIssue(subissue.id, payload);
        const promotedSlug = promoteResponse?.issue?.slug || optimisticSlug;
        setSubissues((prev) => prev.filter((item) => item.id !== subissueId));

        if (parentStatusId && promotedSlug && promotedSlug !== optimisticSlug) {
          wp.hooks.doAction('alpaca.issueDeleted', subissue.id);
          wp.hooks.doAction(
            'alpaca.issueInserted',
            {
              id: subissue.id,
              slug: promotedSlug,
              title: subissue.title,
              // eslint-disable-next-line camelcase
              post_date: new Date().toISOString(),
              assignees: promotedAssignees,
              comment_count: 0,
              meta: {},
            },
            parentStatusId,
          );
        }

        wp.hooks.doAction('alpaca.subissuePromoted', {
          parentIssue: {
            id: issueDetails?.post_id || issueId,
            slug: issueDetails?.post_data?.post_name || '',
            title:
              issueDetails?.post_data?.post_title ||
              issueDetails?.post_data?.post_content ||
              __('Unknown issue', 'alpaca-issue-tracker'),
          },
          promotedIssue: {
            id: subissue.id,
            slug: promotedSlug,
            title: subissue.title,
          },
          subissue,
        });
      } catch (err) {
        wp.hooks.doAction('alpaca.issueDeleted', subissue.id);
        // eslint-disable-next-line no-console
        console.error('Error promoting subissue:', err);
        showNotification(
          __('Failed to promote subissue.', 'alpaca-issue-tracker'),
          'error',
        );
      } finally {
        setLoading(`subissue-promote-${subissueId}`, false);
      }
    },
    [
      allUserObjects,
      issueDetails,
      issueId,
      setLoading,
      showNotification,
      subissues,
    ],
  );

  const handleSubissueDelete = useCallback(
    async (subissueId) => {
      const subissue = subissues.find((item) => item.id === subissueId);
      if (!subissue) {
        return;
      }
      if (subissue.isDraft) {
        setSubissues((prev) => prev.filter((item) => item.id !== subissueId));
        return;
      }
      if (!canDeleteIssues) {
        showNotification(
          __(
            'You do not have permission to delete issues.',
            'alpaca-issue-tracker',
          ),
          'error',
        );
        return;
      }

      setLoading(`subissue-delete-${subissueId}`, true);
      try {
        await deleteIssue(subissue.id);
        setSubissues((prev) => prev.filter((item) => item.id !== subissueId));
        wp.hooks.doAction('alpaca.subissueDeleted', issueDetails, subissue);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Error deleting subissue:', err);
        showNotification(
          __('Failed to delete subissue.', 'alpaca-issue-tracker'),
          'error',
        );
      } finally {
        setLoading(`subissue-delete-${subissueId}`, false);
      }
    },
    [canDeleteIssues, issueDetails, setLoading, showNotification, subissues],
  );

  // Memoized stable props
  const stableUsers = useMemo(() => allUsers, [allUsers]);
  const stableAssignees = useMemo(() => assignees, [assignees]);
  const stableLabels = useMemo(() => allLabels, [allLabels]);

  // issueTabs = which tabs to show for this issue.
  // issueTabsKey = fingerprint of that set (e.g. "comments|agentic"), used as TabPanel's
  // React key. After agentic workflow activity is recorded, AI Log may be added while the modal
  // stays open; changing the key forces the tab bar to rebuild so the new tab appears.
  // Without it, WordPress TabPanel can keep the old tab list and ignore the new tab.
  const issueTabs = useMemo(() => getTabsConfig(issueDetails), [issueDetails]);
  const issueTabsKey = useMemo(
    () => issueTabs.map((tab) => tab.name).join('|'),
    [issueTabs],
  );

  useEffect(() => {
    if (!issueId || isCreating) {
      return undefined;
    }

    const selectIssueTab = (tabName, targetIssueId) => {
      if (targetIssueId && String(targetIssueId) !== String(issueId)) {
        return;
      }

      const tabId = String(tabName || '').trim();
      if (!tabId || !issueTabs.some((tab) => tab.name === tabId)) {
        return;
      }

      setSelectedIssueTab(tabId);
      setIssueTabPanelMountKey((key) => key + 1);
    };

    wp.hooks.addAction(
      'alpaca.issue.selectTab',
      'alpaca/issue-select-tab',
      selectIssueTab,
    );

    return () => {
      wp.hooks.removeAction(
        'alpaca.issue.selectTab',
        'alpaca/issue-select-tab',
      );
    };
  }, [issueId, isCreating, issueTabs]);

  const stableSelectedLabelIds = useMemo(
    () => selectedLabelIds,
    [selectedLabelIds],
  );
  const stableIsLoading = useMemo(
    () => loadingStates.assignees,
    [loadingStates.assignees],
  );
  const stableIsLabelLoading = useMemo(
    () => loadingStates.labels,
    [loadingStates.labels],
  );
  let retrySubmitButtonText;

  if (createdIssueRetry) {
    if (createdIssueRetry.retryReason === 'details') {
      retrySubmitButtonText = __('Retry Save', 'alpaca-issue-tracker');
    } else {
      retrySubmitButtonText = __('Retry Comment', 'alpaca-issue-tracker');
    }
  }

  const currentStatus = issueDetails?.taxonomies?.alpaca_status?.[0];
  const isLastStatus = useMemo(() => {
    if (!currentStatus || !allStatuses.length) return true;
    return (
      allStatuses.findIndex((s) => s.term_id === currentStatus.term_id) ===
      allStatuses.length - 1
    );
  }, [currentStatus, allStatuses]);

  const nextStatusName = useMemo(() => {
    if (!allStatuses.length) return '';
    const current = issueDetails?.taxonomies?.alpaca_status?.[0];
    if (!current) return allStatuses[0]?.name || '';
    const currentIndex = allStatuses.findIndex(
      (s) => s.term_id === current.term_id,
    );
    if (currentIndex === -1) return allStatuses[0]?.name || '';
    const next = allStatuses[currentIndex + 1];
    return next?.name || '';
  }, [issueDetails, allStatuses]);

  const isRTL =
    typeof document !== 'undefined' &&
    ((document.documentElement && document.documentElement.dir === 'rtl') ||
      document.dir === 'rtl');

  const statusLabel = isCreating
    ? (() => {
        if (!allStatuses.length) return __('Unknown', 'alpaca-issue-tracker');
        const sorted = [...allStatuses].sort(
          (a, b) => (a.term_score || 0) - (b.term_score || 0),
        );
        return sorted[0]?.name || __('Unknown', 'alpaca-issue-tracker');
      })()
    : currentStatus?.name || __('Unknown', 'alpaca-issue-tracker');

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') {
      return undefined;
    }

    document.body.classList.add('alpaca-details-modal-open');

    return () => {
      document.body.classList.remove('alpaca-details-modal-open');
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const checklistItems = subissues.filter(
    (subissue) => !subissue?.isDraft && subissue?.id,
  );
  const showChecklist = subissues.length > 0 || isChecklistExpanded;
  const checklistProgress = {
    total: checklistItems.length,
    completed: checklistItems.filter((subissue) => subissue?.isCompleted)
      .length,
  };
  const checklistProgressLabel = sprintf(
    /* translators: 1: number of completed checklist items, 2: total checklist items. */
    __('%1$d of %2$d complete', 'alpaca-issue-tracker'),
    checklistProgress.completed,
    checklistProgress.total,
  );

  return (
    <>
      <Modal
        size="fill"
        onRequestClose={onClose}
        className="alpaca-details-modal"
        headerActions={
          !isCreating && (
            <Dropdown
              popoverProps={{ placement: 'bottom-end' }}
              renderToggle={({ onToggle }) => (
                <Tooltip text={__('Options', 'alpaca-issue-tracker')}>
                  <Button
                    className="alpaca-modal-options-button components-button has-icon"
                    onClick={onToggle}
                  >
                    <span className="dashicons dashicons-ellipsis"></span>
                  </Button>
                </Tooltip>
              )}
              renderContent={() => (
                <MenuGroup>
                  <MenuItem
                    icon="admin-page"
                    iconPosition="left"
                    onClick={() => {
                      const slug =
                        issueDetails?.slug ||
                        issueDetails?.post_data?.post_name ||
                        '';

                      copyTextToClipboard(
                        slug,
                        __(
                          'Issue ID copied to clipboard.',
                          'alpaca-issue-tracker',
                        ),
                        __(
                          'Failed to copy issue ID to clipboard.',
                          'alpaca-issue-tracker',
                        ),
                      );
                    }}
                  >
                    {__('Copy Issue ID', 'alpaca-issue-tracker')}{' '}
                    <code className="alpaca-menu-code">
                      {issueDetails?.slug || issueDetails?.post_data?.post_name}
                    </code>
                  </MenuItem>
                  <MenuItem
                    icon="admin-links"
                    iconPosition="left"
                    onClick={() => {
                      const slug =
                        issueDetails?.slug ||
                        issueDetails?.post_data?.post_name ||
                        '';
                      const permalink = slug
                        ? `${getProjectBoardUrl()}&issue=${encodeURIComponent(
                            slug,
                          )}`
                        : '';

                      copyTextToClipboard(
                        permalink,
                        __(
                          'Issue permalink copied to clipboard.',
                          'alpaca-issue-tracker',
                        ),
                        __(
                          'Failed to copy issue permalink to clipboard.',
                          'alpaca-issue-tracker',
                        ),
                      );
                    }}
                    disabled={
                      !issueDetails?.slug && !issueDetails?.post_data?.post_name
                    }
                  >
                    {__('Copy Issue Permalink', 'alpaca-issue-tracker')}
                  </MenuItem>
                  {!isLastStatus && (
                    <MenuItem
                      icon={isRTL ? 'arrow-left-alt' : 'arrow-right-alt'}
                      iconPosition="left"
                      onClick={handleProgressIssue}
                      disabled={loadingStates.status}
                    >
                      <>
                        {__('Progress Issue to', 'alpaca-issue-tracker')}
                        {'\u00A0'}
                        <strong>{nextStatusName}</strong>
                      </>
                    </MenuItem>
                  )}
                  {canDeleteIssues && (
                    <MenuItem
                      icon="trash"
                      iconPosition="left"
                      isDestructive
                      onClick={() => setShowDeleteConfirm(true)}
                    >
                      {__('Trash Issue', 'alpaca-issue-tracker')}
                    </MenuItem>
                  )}
                </MenuGroup>
              )}
            />
          )
        }
      >
        {error && (
          <div className="notice notice-error">
            <p>{error}</p>
            <Button onClick={refetchData}>
              {__('Retry', 'alpaca-issue-tracker')}
            </Button>
          </div>
        )}

        {isLoadingDetails && !isCreating && (
          <p>{__('Loading…', 'alpaca-issue-tracker')}</p>
        )}
        {((!isLoadingDetails && issueDetails && issueDetails.success) ||
          isCreating) && (
          <div className="alpaca-issue-details">
            <div className="alpaca-issue-main column">
              <div className="alpaca-issue-title-row">
                <EditableTitle
                  isEditing={isEditingTitle}
                  title={editedTitle}
                  highlightQuery={activeSearchQuery}
                  onEditStart={() => setIsEditingTitle(true)}
                  onChange={setEditedTitle}
                  onSave={handleTitleSave}
                  onCancel={handleTitleCancel}
                  placeholder={
                    isCreating
                      ? __(
                          'Enter a title to create issue…',
                          'alpaca-issue-tracker',
                        )
                      : ''
                  }
                />
                {!isCreating && (
                  <StarControl
                    className="alpaca-issue-watch-indicator"
                    watched={Boolean(isIssueWatched)}
                    onToggle={handleWatchToggle}
                    disabled={isWatchlistLoading}
                  />
                )}
              </div>

              {!isCreating && (
                <div className="alpaca-issue-meta alpaca-flex-align">
                  <span className="alpaca-issue-meta-group">
                    <span className="alpaca-issue-meta-prefix">
                      {__('Created by', 'alpaca-issue-tracker')}
                    </span>
                    <User user={issueDetails.post_data.post_author} />
                  </span>
                  <span className="alpaca-issue-meta-group">
                    <Time
                      value={
                        issueDetails.post_data.post_date_gmt ||
                        issueDetails.post_data.post_date
                      }
                      isGmt={Boolean(issueDetails.post_data.post_date_gmt)}
                      type="relative"
                    />
                  </span>
                  <StatusPill className="alpaca-issue-status-meta">
                    {statusLabel}
                  </StatusPill>
                </div>
              )}

              <div className="alpaca-details-grid">
                <PriorityRow
                  isHighPriority={isHighPriority}
                  onChange={handlePriorityChange}
                  isLoading={loadingStates.priority}
                />

                <DeadlineRow
                  deadline={deadline}
                  onChange={handleDeadlineChange}
                  onClear={handleDeadlineClear}
                  isLoading={loadingStates.deadline}
                />

                <AssigneeRow
                  assignees={stableAssignees}
                  allUsers={stableUsers}
                  allUserObjects={allUserObjects}
                  onChange={handleAssigneeChange}
                  isLoading={stableIsLoading}
                />

                <LabelsRow
                  labels={stableLabels}
                  selectedIds={stableSelectedLabelIds}
                  onChange={handleLabelChange}
                  isLoading={stableIsLabelLoading}
                />
              </div>

              {wp.hooks.applyFilters('alpaca.issue.belowmeta', null, {
                issueId,
                meta: issueDetails?.meta || {},
                isCreating,
                registerAfterCreate: registerAfterIssueCreated,
              })}

              {isCreating && (
                <div className="alpaca-issue-comment-section">
                  <CommentForm
                    value={issueComment}
                    onChange={setIssueComment}
                    textareaRef={issueCommentRef}
                    placeholder={__(
                      'Add a comment to the issue…',
                      'alpaca-issue-tracker',
                    )}
                    issueId={null}
                    showNotification={showNotification}
                    onSubmit={handleCreateIssue}
                    dataSource="create"
                    searchScopeIssueIds={searchScopeIssueIds}
                    submitButtonText={retrySubmitButtonText}
                    submitButtonDisabled={
                      loadingStates.title ||
                      (!createdIssueRetry &&
                        (!editedTitle || !editedTitle.trim()))
                    }
                    isSubmitting={loadingStates.title}
                  />
                </div>
              )}

              {!isCreating && (
                <div id="subissues" className="alpaca-subissues-block">
                  {showChecklist ? (
                    <div className="alpaca-details-grid__label alpaca-subissues-header">
                      <span className="alpaca-subissues-title">
                        {__('Checklist', 'alpaca-issue-tracker')}
                      </span>
                      {checklistProgress.total > 0 && (
                        <div className="alpaca-subissues-progress">
                          <span>{checklistProgressLabel}</span>
                          <div
                            className="alpaca-subissues-progress-bar"
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuenow={checklistProgress.completed}
                            aria-valuemax={checklistProgress.total}
                            aria-label={__(
                              'Checklist progress',
                              'alpaca-issue-tracker',
                            )}
                            aria-valuetext={checklistProgressLabel}
                          >
                            <span
                              className="alpaca-subissues-progress-fill"
                              aria-hidden="true"
                              style={{
                                width: `${
                                  (checklistProgress.completed /
                                    checklistProgress.total) *
                                  100
                                }%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <Button
                      className="alpaca-subissues-add-checklist"
                      isTertiary
                      onClick={(event) => {
                        setIsChecklistExpanded(true);
                        handleAddSubissueDraft(event.detail > 0);
                      }}
                    >
                      {__('Add a checklist', 'alpaca-issue-tracker')}
                    </Button>
                  )}
                  {showChecklist && (
                    <div className="alpaca-subissues">
                      <ul className="alpaca-subissues-list">
                        {subissues.map((subissue) => {
                          const subissueAssignees = (
                            Array.isArray(subissue.assignees)
                              ? subissue.assignees
                              : []
                          ).map((assignee) => assignee.name);
                          const isCompleteLoading =
                            loadingStates[`subissue-complete-${subissue.id}`];
                          const isDeleteLoading =
                            loadingStates[`subissue-delete-${subissue.id}`];
                          const isPromoteLoading =
                            loadingStates[`subissue-promote-${subissue.id}`];
                          const isSaveLoading =
                            loadingStates[`subissue-${subissue.id}`];
                          const isAssigneeLoading =
                            loadingStates[`subissue-assignees-${subissue.id}`];

                          return (
                            <li
                              key={subissue.id}
                              className={`alpaca-subissues-item ${
                                subissue.isCompleted ? 'is-completed' : ''
                              } ${subissue.isDraft ? 'is-draft' : ''}`}
                            >
                              <div
                                className={`alpaca-subissues-main ${
                                  subissue.isDraft ? 'is-draft' : ''
                                }`}
                              >
                                {subissue.isDraft ? (
                                  <span
                                    className="alpaca-subissues-checkbox-placeholder"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <CheckboxControl
                                    __nextHasNoMarginBottom
                                    label=""
                                    hideLabelFromVision
                                    checked={subissue.isCompleted}
                                    onChange={(isChecked) =>
                                      handleSubissueToggleCompleted(
                                        subissue.id,
                                        isChecked,
                                      )
                                    }
                                    disabled={isCompleteLoading}
                                  />
                                )}
                                <SubissueTitleField
                                  value={subissue.title}
                                  placeholder={
                                    subissue.isDraft
                                      ? __(
                                          'Add a checklist item…',
                                          'alpaca-issue-tracker',
                                        )
                                      : __(
                                          'Enter title…',
                                          'alpaca-issue-tracker',
                                        )
                                  }
                                  autoFocusOnMount={
                                    subissue.isDraft && subissue.isEditing
                                  }
                                  focusFromPointer={subissue.focusFromPointer}
                                  onChange={(newValue) =>
                                    handleSubissueDraftChange(
                                      subissue.id,
                                      newValue,
                                    )
                                  }
                                  onFocus={() =>
                                    setSubissues((prev) =>
                                      prev.map((item) =>
                                        item.id === subissue.id
                                          ? { ...item, isEditing: true }
                                          : item,
                                      ),
                                    )
                                  }
                                  onBlur={
                                    subissue.isDraft
                                      ? undefined
                                      : () =>
                                          handleSubissueTitleSave(subissue.id)
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                      event.preventDefault();
                                      handleSubissueTitleSave(subissue.id);
                                    } else if (event.key === 'Escape') {
                                      event.preventDefault();
                                      handleSubissueTitleCancel(subissue.id);
                                    }
                                  }}
                                  disabled={isSaveLoading}
                                />
                                {subissue.isDraft && (
                                  <div className="alpaca-subissues-draft-actions">
                                    <Button
                                      variant="secondary"
                                      size="small"
                                      onClick={() =>
                                        handleSubissueTitleSave(subissue.id)
                                      }
                                      disabled={
                                        isSaveLoading || !subissue.title.trim()
                                      }
                                    >
                                      {__('Add item', 'alpaca-issue-tracker')}
                                    </Button>
                                    <CancelButton
                                      label={__(
                                        'Cancel adding checklist item',
                                        'alpaca-issue-tracker',
                                      )}
                                      onMouseDown={(event) =>
                                        event.preventDefault()
                                      }
                                      onClick={() =>
                                        handleSubissueTitleCancel(subissue.id)
                                      }
                                      disabled={isSaveLoading}
                                    />
                                  </div>
                                )}
                                {!subissue.isDraft && (
                                  <>
                                    <SubissueAssigneeControl
                                      assignees={subissueAssignees}
                                      allUsers={stableUsers}
                                      allUserObjects={allUserObjects}
                                      onChange={(newAssignees) =>
                                        handleSubissueAssigneeChange(
                                          subissue.id,
                                          newAssignees,
                                        )
                                      }
                                      isDraft={subissue.isDraft}
                                      isLoading={isAssigneeLoading}
                                    />
                                    <Button
                                      className="alpaca-subissues-promote"
                                      icon={
                                        <span className="alpaca-icon-promote"></span>
                                      }
                                      label={__(
                                        'Promote',
                                        'alpaca-issue-tracker',
                                      )}
                                      showTooltip
                                      tooltipPosition="top"
                                      onMouseDown={(event) =>
                                        event.preventDefault()
                                      }
                                      onClick={() =>
                                        handleSubissuePromote(subissue.id)
                                      }
                                      disabled={isPromoteLoading}
                                    />
                                    {canDeleteIssues && (
                                      <Button
                                        className="alpaca-subissues-delete"
                                        icon="trash"
                                        label={__(
                                          'Delete',
                                          'alpaca-issue-tracker',
                                        )}
                                        showTooltip
                                        tooltipPosition="top"
                                        isDestructive
                                        onMouseDown={(event) =>
                                          event.preventDefault()
                                        }
                                        onClick={() =>
                                          handleSubissueDelete(subissue.id)
                                        }
                                        disabled={isDeleteLoading}
                                      />
                                    )}
                                  </>
                                )}
                              </div>
                            </li>
                          );
                        })}
                        {!subissues.some((subissue) => subissue.isDraft) && (
                          <li className="alpaca-subissues-add-item">
                            <div className="alpaca-subissues-main alpaca-subissues-add-row">
                              <span
                                className="alpaca-subissues-checkbox-placeholder"
                                aria-hidden="true"
                              />
                              <SubissueTitleField
                                value=""
                                placeholder={__(
                                  'Add a checklist item…',
                                  'alpaca-issue-tracker',
                                )}
                                onChange={handleSubissuePlaceholderChange}
                                onFocus={(event) =>
                                  handleAddSubissueDraft(
                                    event.currentTarget.hasAttribute(
                                      'data-pointer-focused',
                                    ),
                                  )
                                }
                              />
                            </div>
                          </li>
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {!isCreating &&
                wp.hooks.applyFilters('alpaca.issue.abovetabs', null, {
                  issueId,
                  meta: issueDetails?.meta || {},
                })}

              {!isCreating && (
                <TabPanel
                  key={`${issueTabsKey}-${issueTabPanelMountKey}`}
                  className="alpaca-issue-tabs"
                  initialTabName={selectedIssueTab}
                  onSelect={setSelectedIssueTab}
                  tabs={issueTabs}
                >
                  {(tab) => {
                    if (tab.name === 'errors') {
                      return (
                        <ErrorsTab
                          errorsJson={
                            issueDetails.meta.alpaca_errors ||
                            issueDetails.meta.errors
                          }
                        />
                      );
                    }
                    return (
                      <TabContent
                        tab={tab}
                        issueDetails={issueDetails}
                        issueId={issueId}
                        searchScopeIssueIds={searchScopeIssueIds}
                        activeSearchQuery={activeSearchQuery}
                        commentRefreshKey={commentRefreshKey}
                        showNotification={showNotification}
                      />
                    );
                  }}
                </TabPanel>
              )}
            </div>
          </div>
        )}

        {!isCreating &&
          !isLoadingDetails &&
          (!issueDetails || !issueDetails.success) && (
            <p>
              {issueDetails?.message ||
                __('Could not load issue details.', 'alpaca-issue-tracker')}
            </p>
          )}

        {snackbars.length > 0 && (
          <div className="alpaca-snackbar-stack">
            {snackbars.map((snackbar) => (
              <Snackbar
                key={snackbar.id}
                className={`alpaca-snackbar alpaca-snackbar-${
                  snackbar.type || 'error'
                } ${snackbar.isClosing ? 'is-closing' : ''}`}
                onClose={() => dismissSnackbar(snackbar.id)}
              >
                <div className="alpaca-snackbar-content">
                  <span>{snackbar.message}</span>
                </div>
              </Snackbar>
            ))}
          </div>
        )}
      </Modal>

      {canDeleteIssues && showDeleteConfirm && (
        <div className="alpaca-confirm-overlay">
          <div className="alpaca-confirm-box">
            <h2>{__('Delete Issue?', 'alpaca-issue-tracker')}</h2>
            <p>
              {__(
                'Are you sure you want to trash this issue?',
                'alpaca-issue-tracker',
              )}
            </p>

            <div>
              <Button
                isPrimary
                isDestructive
                onClick={() => {
                  onDelete(issueId);
                  setShowDeleteConfirm(false);
                }}
              >
                {__('Delete', 'alpaca-issue-tracker')}
              </Button>

              <Button onClick={() => setShowDeleteConfirm(false)}>
                {__('Cancel', 'alpaca-issue-tracker')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

AlpacaIssue.propTypes = {
  issueId: PropTypes.string.isRequired,
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  canDeleteIssues: PropTypes.bool,
  onAssigneesChange: PropTypes.func.isRequired,
  onDeadlineChange: PropTypes.func.isRequired,
  /**
   * Called when the issue status changes.
   *
   * @param {number} issueId       Issue ID.
   * @param {Object} nextStatus    New status term object.
   * @param {Object} currentStatus Previous status term object.
   * @param {Object} issueDetails  Full issue details.
   */
  onStatusChange: PropTypes.func.isRequired,
  onIssueTitleChange: PropTypes.func.isRequired,
  onLabelsChange: PropTypes.func,
  isCreating: PropTypes.bool,
  initialStatusId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  onIssueCreated: PropTypes.func,
  activeSearchQuery: PropTypes.string,
  searchScopeIssueIds: PropTypes.arrayOf(
    PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  ),
};

export default AlpacaIssue;
