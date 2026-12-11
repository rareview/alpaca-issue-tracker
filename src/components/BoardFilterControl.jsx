const { useState, useRef, useMemo, useEffect, createPortal } = wp.element;
const { __ } = wp.i18n;
const { Popover, Tooltip } = wp.components;

import { getActiveFilter, buildBoardOptions } from '../utils/filters';
import { normalizeLabelColor } from '../utils/labelColor';

import PropTypes from 'prop-types';
import Icon from './icons/Icon';

/**
 * Resolve a readable assignee name from mixed API payload shapes.
 *
 * @param {Object|null} assignee Assignee object.
 * @return {string} Resolved display name.
 */
function getAssigneeDisplayName(assignee) {
  if (!assignee || typeof assignee !== 'object') {
    return '';
  }

  return String(
    assignee.displayName ||
      assignee.display_name ||
      assignee.name ||
      assignee.slug ||
      '',
  );
}

/**
 * Render active label trigger content.
 *
 * @param {Object|null} activeLabelFilter Active label filter.
 * @return {JSX.Element} Trigger label content.
 */
function renderLabelTriggerLabel(activeLabelFilter) {
  if (!activeLabelFilter) {
    return (
      <>
        <Icon
          name="tag"
          className="alpaca-filter-control-icon"
          aria-hidden="true"
        />
        <span>{__('Label', 'alpaca-issue-tracker')}</span>
      </>
    );
  }

  return (
    <span
      className="alpaca-filter-control-current alpaca-label-pill"
      style={{
        backgroundColor: normalizeLabelColor(activeLabelFilter.color),
        color: '#fff',
      }}
    >
      {activeLabelFilter.name || __('Label', 'alpaca-issue-tracker')}
    </span>
  );
}

/**
 * Render active assignee trigger content.
 *
 * @param {Object|null} activeAssigneeFilter Active assignee filter.
 * @return {JSX.Element} Trigger label content.
 */
function renderAssigneeTriggerLabel(activeAssigneeFilter) {
  if (!activeAssigneeFilter) {
    return (
      <>
        <Icon
          name="person"
          className="alpaca-filter-control-icon"
          aria-hidden="true"
        />
        <span>{__('Assignee', 'alpaca-issue-tracker')}</span>
      </>
    );
  }

  return (
    <span className="alpaca-filter-control-current alpaca-filter-control-current-assignee">
      {activeAssigneeFilter.avatar ? (
        <img
          className="alpaca-filter-control-avatar"
          src={activeAssigneeFilter.avatar}
          alt=""
          aria-hidden="true"
        />
      ) : (
        <Icon
          name="person"
          className="alpaca-filter-control-icon"
          aria-hidden="true"
        />
      )}
      <span className="alpaca-filter-control-current-text">
        {activeAssigneeFilter.displayName ||
          __('Assignee', 'alpaca-issue-tracker')}
      </span>
    </span>
  );
}

/**
 * Board filter control mounted in board controls row.
 *
 * @param {Object}   root0               Component props.
 * @param {string}   root0.selector      Controls mount selector.
 * @param {Array}    root0.containers    Board container data.
 * @param {Object}   root0.activeFilter  Current active filter.
 * @param {Function} root0.onSetFilter   Set filter callback.
 * @param {Function} root0.onClearFilter Clear filter callback.
 * @return {JSX.Element|null} Filter control portal.
 */
function BoardFilterControl({
  selector,
  containers,
  activeFilter,
  onSetFilter,
  onClearFilter,
}) {
  const [openPopoverType, setOpenPopoverType] = useState('');
  const labelTriggerRef = useRef(null);
  const assigneeTriggerRef = useRef(null);
  const deadlineTriggerRef = useRef(null);

  const { labels, assignees } = useMemo(
    () => buildBoardOptions(containers),
    [containers],
  );

  useEffect(() => {
    if (!openPopoverType || typeof document === 'undefined') {
      return undefined;
    }

    const optionList = document.getElementById(
      `alpaca-filter-control-list-${openPopoverType}`,
    );
    const selectedOption = optionList?.querySelector(
      '[role="option"][aria-selected="true"]',
    );
    const firstOption = optionList?.querySelector('[role="option"]');
    (selectedOption || firstOption)?.focus();
  }, [openPopoverType]);

  useEffect(() => {
    if (!openPopoverType || typeof document === 'undefined') {
      return undefined;
    }

    const handlePointerDown = (event) => {
      const target = event.target;

      if (!target) {
        return;
      }

      if (
        (labelTriggerRef.current && labelTriggerRef.current.contains(target)) ||
        (assigneeTriggerRef.current &&
          assigneeTriggerRef.current.contains(target)) ||
        (deadlineTriggerRef.current &&
          deadlineTriggerRef.current.contains(target))
      ) {
        return;
      }

      const popoverNodes = Array.from(
        document.querySelectorAll('.alpaca-filter-control-popover'),
      );
      const clickedInsidePopover = popoverNodes.some(
        (popoverNode) => popoverNode && popoverNode.contains(target),
      );

      if (clickedInsidePopover) {
        return;
      }

      setOpenPopoverType('');
    };

    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('touchstart', handlePointerDown, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('touchstart', handlePointerDown, true);
    };
  }, [openPopoverType]);

  if (typeof document === 'undefined' || typeof createPortal !== 'function') {
    return null;
  }

  const mountNode = document.querySelector(selector);
  if (!mountNode) {
    return null;
  }

  const activeLabelFilter = getActiveFilter(activeFilter, 'label');
  const activeAssigneeFilter = getActiveFilter(activeFilter, 'assignee');
  const activeDeadlineFilter = getActiveFilter(activeFilter, 'deadline');
  const deadlineOptions = [
    {
      state: 'soon',
      label: __('Soon', 'alpaca-issue-tracker'),
      icon: 'lucide-hourglass',
    },
    {
      state: 'today',
      label: __('Today', 'alpaca-issue-tracker'),
      icon: 'lucide-alarm-clock',
    },
    {
      state: 'late',
      label: __('Late', 'alpaca-issue-tracker'),
      icon: 'lucide-clock-exclamation-point',
    },
  ];
  const currentDeadlineOption = deadlineOptions.find(
    (option) => option.state === activeDeadlineFilter?.state,
  );
  const resolvedDeadlineLabel =
    currentDeadlineOption?.label ||
    activeDeadlineFilter?.state ||
    __('Due Date', 'alpaca-issue-tracker');

  /**
   * Move focus within a select menu using the standard listbox keys.
   *
   * @param {KeyboardEvent} event Keyboard event.
   */
  const handleOptionListKeyDown = (event) => {
    const navigationKeys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!navigationKeys.includes(event.key)) {
      return;
    }

    const options = Array.from(
      event.currentTarget.querySelectorAll('[role="option"]'),
    );
    if (!options.length) {
      return;
    }

    event.preventDefault();
    const currentIndex = options.indexOf(
      event.currentTarget.ownerDocument.activeElement,
    );
    let nextIndex = 0;

    if (event.key === 'End') {
      nextIndex = options.length - 1;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'ArrowUp') {
      nextIndex =
        currentIndex <= 0 ? options.length - 1 : currentIndex - 1;
    } else {
      nextIndex = (currentIndex + 1) % options.length;
    }

    options[nextIndex].focus();
  };

  /**
   * Render a select-style filter with a rich, vertical option list.
   *
   * @param {Object}   config                  Control configuration.
   * @param {string}   config.filterType       Filter type.
   * @param {string}   config.tooltipLabel     Tooltip label.
   * @param {string}   config.listLabel        Accessible option-list label.
   * @param {Object}   config.activeValue      Active filter value.
   * @param {Array}    config.options          Available option items.
   * @param {Object}   config.triggerRef       Trigger ref.
   * @param {Function} config.renderTrigger    Trigger content renderer.
   * @param {Function} config.renderOption     Option content renderer.
   * @param {Function} config.getOptionKey     Option key resolver.
   * @param {Function} config.isOptionSelected Selected-state resolver.
   * @param {Function} config.onSelectOption   Option selection callback.
   * @return {JSX.Element}                       Control markup.
   */
  const renderFilterControl = ({
    filterType,
    tooltipLabel,
    listLabel,
    activeValue,
    options,
    triggerRef,
    renderTrigger,
    renderOption,
    getOptionKey,
    isOptionSelected,
    onSelectOption,
  }) => {
    const isOpen = openPopoverType === filterType;
    const listId = `alpaca-filter-control-list-${filterType}`;

    /**
     * Close the menu from the trigger's position in the tab order.
     *
     * @param {KeyboardEvent} event Keyboard event.
     */
    const handleMenuDismissKey = (event) => {
      if (event.key !== 'Escape' && event.key !== 'Tab') {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }

      // Restore the trigger before the browser tabs out of the portaled menu.
      triggerRef.current?.focus();
      setOpenPopoverType('');
    };

    return (
      <div
        className={`alpaca-board-filter-control ${filterType === 'deadline' ? 'alpaca-deadline-filter-control' : ''} ${activeValue ? 'is-active-filter' : ''} ${isOpen ? 'is-open' : ''}`}
      >
        <Tooltip text={tooltipLabel}>
          <button
            type="button"
            className={`alpaca-filter-control-trigger alpaca-board-control ${isOpen ? 'is-open' : ''}`}
            onClick={() =>
              setOpenPopoverType((previousType) =>
                previousType === filterType ? '' : filterType,
              )
            }
            onKeyDown={(event) => {
              if (isOpen) {
                handleMenuDismissKey(event);
              } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
                event.preventDefault();
                setOpenPopoverType(filterType);
              }
            }}
            ref={triggerRef}
            aria-expanded={isOpen}
            aria-haspopup="listbox"
            aria-controls={isOpen ? listId : undefined}
          >
            <span className="alpaca-filter-control-trigger-value">
              {renderTrigger(activeValue)}
            </span>
          </button>
        </Tooltip>

        {activeValue ? (
          <button
            type="button"
            className="alpaca-filter-control-clear"
            onClick={(event) => {
              event.stopPropagation();
              onClearFilter(filterType);
              setOpenPopoverType('');
              triggerRef.current?.focus();
            }}
            aria-label={__('Clear filter', 'alpaca-issue-tracker')}
          >
            <span className="dashicons dashicons-no-alt" aria-hidden="true" />
          </button>
        ) : null}

        {isOpen && triggerRef.current ? (
          <Popover
            anchor={triggerRef.current}
            placement="bottom-start"
            className="alpaca-filter-control-popover"
            onClose={() => setOpenPopoverType('')}
            onFocusOutside={() => setOpenPopoverType('')}
            focusOnMount={false}
            animate={false}
          >
            <div
              className="alpaca-filter-control-popover-content"
              onKeyDownCapture={handleMenuDismissKey}
            >
              {options.length ? (
                <div
                  id={listId}
                  className="alpaca-filter-control-option-list"
                  role="listbox"
                  aria-label={listLabel}
                  tabIndex={-1}
                  onKeyDown={handleOptionListKeyDown}
                >
                  {options.map((option) => {
                    const selected = isOptionSelected(option, activeValue);

                    return (
                      <button
                        type="button"
                        key={getOptionKey(option)}
                        className="alpaca-filter-control-option"
                        role="option"
                        aria-selected={selected}
                        tabIndex={-1}
                        onClick={() => {
                          onSelectOption(option);
                          setOpenPopoverType('');
                          triggerRef.current?.focus();
                        }}
                      >
                        <span className="alpaca-filter-control-option-content">
                          {renderOption(option)}
                        </span>
                        {selected ? (
                          <span
                            className="dashicons dashicons-yes alpaca-filter-control-option-check"
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="alpaca-filter-control-empty" role="status">
                  {__(
                    'No options found on board cards.',
                    'alpaca-issue-tracker',
                  )}
                </p>
              )}
            </div>
          </Popover>
        ) : null}
      </div>
    );
  };

  return createPortal(
    <>
      {renderFilterControl({
        filterType: 'label',
        tooltipLabel: __('Label', 'alpaca-issue-tracker'),
        listLabel: __('Labels', 'alpaca-issue-tracker'),
        activeValue: activeLabelFilter,
        options: labels,
        triggerRef: labelTriggerRef,
        renderTrigger: renderLabelTriggerLabel,
        getOptionKey: (label) =>
          [label.termId, label.slug, label.name].filter(Boolean).join('-') ||
          label.name,
        isOptionSelected: (label, activeValue) =>
          (label.termId &&
            activeValue?.termId &&
            String(label.termId) === String(activeValue.termId)) ||
          (label.slug && activeValue?.slug && label.slug === activeValue.slug) ||
          (!label.termId &&
            !activeValue?.termId &&
            !label.slug &&
            !activeValue?.slug &&
            label.name === activeValue?.name),
        renderOption: (label) => (
          <span
            className="alpaca-label-pill"
            style={{
              backgroundColor: normalizeLabelColor(label.color),
              color: '#fff',
            }}
          >
            {label.name || label.slug || label.termId}
          </span>
        ),
        onSelectOption: (label) => {
          onSetFilter({
            filterType: 'label',
            termId: label.termId,
            slug: label.slug,
            name: label.name,
            color: label.color,
          });
        },
      })}

      {renderFilterControl({
        filterType: 'assignee',
        tooltipLabel: __('Assignee', 'alpaca-issue-tracker'),
        listLabel: __('Assignees', 'alpaca-issue-tracker'),
        activeValue: activeAssigneeFilter,
        options: assignees,
        triggerRef: assigneeTriggerRef,
        renderTrigger: renderAssigneeTriggerLabel,
        getOptionKey: (assignee) => assignee.id,
        isOptionSelected: (assignee, activeValue) =>
          String(assignee.id) === String(activeValue?.id),
        renderOption: (assignee) => (
          <span className="alpaca-filter-control-assignee-option">
            {assignee.avatar ? (
              <img
                className="alpaca-filter-control-avatar"
                src={assignee.avatar}
                alt=""
                aria-hidden="true"
              />
            ) : (
              <Icon
                name="person"
                className="alpaca-filter-control-icon"
                aria-hidden="true"
              />
            )}
            <span>
              {getAssigneeDisplayName(assignee) ||
                __('Assignee', 'alpaca-issue-tracker')}
            </span>
          </span>
        ),
        onSelectOption: (assignee) => {
          onSetFilter({
            filterType: 'assignee',
            id: assignee.id,
            displayName: getAssigneeDisplayName(assignee),
            avatar: assignee.avatar,
          });
        },
      })}

      {renderFilterControl({
        filterType: 'deadline',
        tooltipLabel: __('Due Date', 'alpaca-issue-tracker'),
        listLabel: __('Deadline state', 'alpaca-issue-tracker'),
        activeValue: activeDeadlineFilter,
        options: deadlineOptions,
        triggerRef: deadlineTriggerRef,
        renderTrigger: (activeValue) =>
          activeValue ? (
            <>
              {currentDeadlineOption ? (
                <Icon
                  name={currentDeadlineOption.icon}
                  className="alpaca-filter-control-deadline-icon"
                  aria-hidden="true"
                />
              ) : null}
              <span className="alpaca-filter-control-current-text">
                {resolvedDeadlineLabel}
              </span>
            </>
          ) : (
            <>
              <Icon
                name="calendar"
                className="alpaca-filter-control-icon"
                aria-hidden="true"
              />
              <span>{__('Due Date', 'alpaca-issue-tracker')}</span>
            </>
          ),
        getOptionKey: (option) => option.state,
        isOptionSelected: (option, activeValue) =>
          option.state === activeValue?.state,
        renderOption: (option) => (
          <>
            <Icon
              name={option.icon}
              className="alpaca-filter-control-deadline-icon"
              aria-hidden="true"
            />
            <span>{option.label}</span>
          </>
        ),
        onSelectOption: (option) => {
          onSetFilter({
            filterType: 'deadline',
            state: option.state,
          });
        },
      })}
    </>,
    mountNode,
  );
}

BoardFilterControl.propTypes = {
  selector: PropTypes.string,
  containers: PropTypes.array,
  activeFilter: PropTypes.shape({
    type: PropTypes.string,
    label: PropTypes.shape({
      type: PropTypes.string,
      termId: PropTypes.string,
      slug: PropTypes.string,
      name: PropTypes.string,
      color: PropTypes.string,
    }),
    assignee: PropTypes.shape({
      type: PropTypes.string,
      id: PropTypes.string,
      displayName: PropTypes.string,
      avatar: PropTypes.string,
    }),
    deadline: PropTypes.shape({
      type: PropTypes.string,
      state: PropTypes.string,
    }),
  }),
  onSetFilter: PropTypes.func,
  onClearFilter: PropTypes.func,
};

BoardFilterControl.defaultProps = {
  selector: '#project-board-controls-mount',
  containers: [],
  activeFilter: null,
  onSetFilter: () => {},
  onClearFilter: () => {},
};

export default BoardFilterControl;
