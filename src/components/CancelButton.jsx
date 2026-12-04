import PropTypes from 'prop-types';

const { Button } = wp.components;

/**
 * Render a small accessible cancel button using the WordPress close icon.
 *
 * @param {Object}   props             Component properties.
 * @param {string}   props.label       Accessible button label.
 * @param {Function} props.onClick     Click handler.
 * @param {Function} props.onMouseDown Optional mouse-down handler.
 * @param {boolean}  props.disabled    Whether the button is disabled.
 * @return {JSX.Element} Cancel button.
 */
function CancelButton({
  label,
  onClick,
  onMouseDown,
  disabled,
}) {
  return (
    <Button
      className="alpaca-cancel-button"
      icon={
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          width="24"
          height="24"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M12 13.06l3.712 3.713 1.061-1.06L13.061 12l3.712-3.712-1.06-1.06L12 10.938 8.288 7.227l-1.061 1.06L10.939 12l-3.712 3.712 1.06 1.061L12 13.061z" />
        </svg>
      }
      isSmall
      label={label}
      onClick={onClick}
      onMouseDown={onMouseDown}
      disabled={disabled}
    />
  );
}

CancelButton.propTypes = {
  label: PropTypes.string.isRequired,
  onClick: PropTypes.func.isRequired,
  onMouseDown: PropTypes.func,
  disabled: PropTypes.bool,
};

CancelButton.defaultProps = {
  onMouseDown: undefined,
  disabled: false,
};

export default CancelButton;
