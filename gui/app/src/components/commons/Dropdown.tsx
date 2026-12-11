import classNames from 'classnames';
import {
  forwardRef,
  ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Control,
  FieldError,
  FieldPath,
  FieldValues,
  useController,
  UseControllerProps,
} from 'react-hook-form';
import { ArrowDownIcon, ArrowUpIcon } from './icon/ArrowIcons';
import { a11yClick } from '@/utils/a11y';
import { createPortal } from 'react-dom';

export type DropdownItem = {
  value: string;
  label: ReactNode;
};

export type DropdownDirection = 'up' | 'down';

type DropdownProps = {
  direction?: DropdownDirection;
  variant?: 'primary' | 'secondary' | 'tertiary';
  alignment?: 'left' | 'right';
  display?: 'fit' | 'block';
  placeholder: string;
  name: string;
  items: DropdownItem[];
  maxHeight?: string | number;
  error?: FieldError;
  renderValue?: (item: DropdownItem | undefined) => ReactNode;
  hideChevron?: boolean;
  triggerClassName?: string;
  ariaLabel?: string;
};

function DropdownItem({
  item,
  variant,
  onSelected,
  isOpen,
  value,
  innerFocusValue,
  name,
}: {
  item: DropdownItem;
  variant: Required<DropdownProps>['variant'];
  onSelected: () => void;
  isOpen: boolean;
  value: any;
  innerFocusValue: string | null;
  name: string;
}) {
  const variantStyles = {
    primary:
      'text-background-20 hover:text-background-10 hover:bg-background-50/60 focus:text-background-10 focus:bg-background-50/60 rounded-[8px] mx-1 my-0.5 px-2 py-1.5 transition-colors',
    secondary:
      'text-background-20 hover:text-background-10 hover:bg-background-60/60 focus:text-background-10 focus:bg-background-60/60 rounded-[8px] mx-1 my-0.5 px-2 py-1.5 transition-colors',
    tertiary:
      'bg-accent-background-20 hover:bg-accent-background-40 focus:bg-accent-background-40 text-white rounded-[8px] mx-1 my-0.5 px-2 py-1.5 transition-colors',
  };

  return (
    <div
      className={classNames(
        'py-2 px-4 min-w-max cursor-pointer',
        variantStyles[variant],
        innerFocusValue === item.value && 'ring-inset ring-4'
      )}
      onClick={onSelected}
      onKeyDown={(e) => a11yClick(e) && onSelected()}
      tabIndex={-1}
      aria-hidden={!isOpen}
      data-checked={item.value === value}
      id={`__dropdownList-${name}-item-${item.value}`}
    >
      {item.label}
    </div>
  );
}

type DropdownListProps = {
  isOpen: boolean;
  onSelect: (item: DropdownItem) => void;
  value: any;
  innerFocusValue: string | null;
} & Pick<
  Required<DropdownProps>,
  | 'display'
  | 'alignment'
  | 'direction'
  | 'items'
  | 'variant'
  | 'maxHeight'
  | 'name'
>;

const DropdownList = forwardRef<HTMLDivElement, DropdownListProps>(function (
  {
    isOpen,
    onSelect,
    value,
    innerFocusValue,
    display,
    alignment,
    direction,
    items,
    variant,
    maxHeight,
    name,
  },
  ref
) {
  const listRef = useRef<HTMLUListElement>(null);
  const activeIndex = items.findIndex(
    (item) => item.value === (innerFocusValue ?? value)
  );

  // Keep the scroll position during close, then reset before revealing the list.
  useLayoutEffect(() => {
    if (isOpen && listRef.current) listRef.current.scrollTop = 0;
  }, [isOpen]);

  useLayoutEffect(() => {
    if (isOpen && activeIndex >= 0) {
      listRef.current?.children[activeIndex]?.scrollIntoView({
        block: 'nearest',
      });
    }
  }, [isOpen, activeIndex, innerFocusValue]);

  const variantStyles = {
    primary: 'glass-popover shadow-2xl',
    secondary: 'glass-popover shadow-2xl',
    tertiary:
      'bg-accent-background-30 shadow-2xl border border-background-10/15',
  };

  const getDisplayStyle = () => {
    if (display === 'block') {
      return {
        left: 'var(--dropdown-field-left)',
        right: 'var(--dropdown-field-right)',
      };
    }
    return alignment === 'left'
      ? { left: 'var(--dropdown-field-left)' }
      : { right: 'var(--dropdown-field-right)' };
  };

  const directionStyles = {
    up: {
      bottom: 'calc(var(--dropdown-field-top) + 0.75rem)',
    },
    down: {
      top: 'calc(var(--dropdown-field-bottom) + 0.75rem)',
    },
  };

  return (
    <div
      className={classNames(
        'grid fixed z-50 overflow-hidden transition-all rounded-xl',
        isOpen
          ? 'grid-rows-[1fr] opacity-100 scale-100'
          : 'grid-rows-[0fr] opacity-0 scale-95 pointer-events-none !border-0 !border-transparent !shadow-none',
        variantStyles[variant]
      )}
      style={{
        ...getDisplayStyle(),
        ...directionStyles[direction],
      }}
      ref={ref}
      id={`__dropdownList-${name}`}
    >
      <ul
        ref={listRef}
        className="flex flex-col min-h-0 text-sm overflow-y-scroll dropdown-scroll overscroll-contain"
        style={{ maxHeight }}
      >
        {items.map((item) => (
          <DropdownItem
            item={item}
            variant={variant}
            onSelected={() => onSelect(item)}
            isOpen={isOpen}
            key={item.value}
            value={value}
            innerFocusValue={innerFocusValue}
            name={name}
          />
        ))}
      </ul>
    </div>
  );
});

export function DropdownInside({
  direction = 'up',
  variant = 'primary',
  alignment = 'right',
  display = 'fit',
  placeholder,
  name,
  items,
  maxHeight = '50vh',
  value,
  onChange,
  error,
  renderValue,
  hideChevron = false,
  triggerClassName,
  ariaLabel,
}: DropdownProps & { value: string; onChange: (value: string) => void }) {
  const [isOpen, setIsOpen] = useState(false);

  useLayoutEffect(() => {
    ref.current?.focus();
  }, [value]);

  const variantStyles = {
    primary:
      'bg-background-60/50 hover:bg-background-50/70 border-background-50/60 dark:border-background-10/10',
    secondary:
      'bg-background-70/50 hover:bg-background-60/70 border-background-50/60 dark:border-background-10/10',
    tertiary:
      'bg-accent-background-20 hover:bg-accent-background-40 text-white border-accent-background-10/30',
  };

  const displayStyles = {
    fit: 'w-fit',
    block: 'w-full',
  };

  const getShownValue = (value: any) => {
    const selectedItem = value
      ? items.find((item) => item.value === value)
      : undefined;
    if (renderValue) {
      return renderValue(selectedItem);
    }
    return selectedItem?.label ?? placeholder;
  };

  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [innerFocusIndex, setInnerFocusIndex] = useState<number | null>(null);
  const focusedItem =
    innerFocusIndex === null ? undefined : items[innerFocusIndex];
  const getCurrentActiveIndex = () => {
    return items.findIndex((item) => item.value === value);
  };
  const innerFocusPrev = () => {
    const current = innerFocusIndex ?? getCurrentActiveIndex();

    setInnerFocusIndex(current > 0 ? current - 1 : current);
  };
  const innerFocusNext = () => {
    const current = innerFocusIndex ?? getCurrentActiveIndex();

    setInnerFocusIndex(current < items.length - 1 ? current + 1 : current);
  };

  const updateFieldBoundingRect = () => {
    if (!ref.current || !listRef.current) {
      return;
    }
    const boundingRect = ref.current.getBoundingClientRect();

    const left = boundingRect.left;
    const right = window.innerWidth - boundingRect.right;
    const top = window.innerHeight - boundingRect.top;
    const bottom = boundingRect.bottom;
    listRef.current?.style.setProperty('--dropdown-field-left', `${left}px`);
    listRef.current?.style.setProperty('--dropdown-field-right', `${right}px`);
    listRef.current?.style.setProperty('--dropdown-field-top', `${top}px`);
    listRef.current?.style.setProperty(
      '--dropdown-field-bottom',
      `${bottom}px`
    );
  };
  useLayoutEffect(updateFieldBoundingRect, [ref.current]);
  // Follow the field only while the list is open.
  useLayoutEffect(() => {
    if (!isOpen) return;
    updateFieldBoundingRect();
    window.addEventListener('scroll', updateFieldBoundingRect, true);
    window.addEventListener('resize', updateFieldBoundingRect, true);
    return () => {
      window.removeEventListener('scroll', updateFieldBoundingRect, true);
      window.removeEventListener('resize', updateFieldBoundingRect, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setInnerFocusIndex(null);
    }
  }, [isOpen]);

  return (
    <>
      <div
        className={classNames(
          'min-h-[42px] text-background-10 text-left dropdown',
          displayStyles[display]
        )}
        onClick={() => setIsOpen(!isOpen)}
        onKeyDown={(e) => {
          if (!isOpen) {
            if (a11yClick(e)) {
              setInnerFocusIndex(
                items.findIndex((item) => item.value === value)
              );
              setIsOpen(!isOpen);
              e.preventDefault();
              return;
            }

            if (e.key === 'ArrowDown') {
              setInnerFocusIndex(0);
              setIsOpen(true);
              e.preventDefault();
              return;
            }

            if (e.key === 'ArrowUp') {
              setInnerFocusIndex(items.length - 1);
              setIsOpen(true);
              e.preventDefault();
              return;
            }
          } else {
            if (a11yClick(e)) {
              e.preventDefault();
              if (!focusedItem) {
                setIsOpen(false);
                return;
              }

              onChange(focusedItem.value);
              setIsOpen(false);
            }
            switch (e.key) {
              case 'ArrowUp':
                innerFocusPrev();
                e.preventDefault();
                return;
              case 'ArrowDown':
                innerFocusNext();
                e.preventDefault();
                return;
              case 'Escape':
                setIsOpen(false);
                return;
              case 'Home':
                setInnerFocusIndex(0);
                return;
              case 'End':
                setInnerFocusIndex(items.length - 1);
                return;
            }
          }
        }}
        onBlur={(e) => {
          if (
            e.currentTarget.contains(e.relatedTarget) ||
            listRef?.current?.contains(e.relatedTarget)
          ) {
            return;
          }

          setIsOpen(false);
        }}
      >
        <div
          className={classNames(
            'flex flex-row items-center rounded-[12px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-background-30/40 relative border transition-all text-ui-xs shadow-2xs',
            triggerClassName ?? 'justify-between gap-2 pl-3.5 pr-3 py-2',
            variantStyles[variant]
          )}
          tabIndex={0}
          ref={ref}
          aria-controls={`__dropdownList-${name}`}
          aria-expanded={isOpen}
          aria-label={ariaLabel}
          title={ariaLabel}
          aria-activedescendant={
            focusedItem
              ? `__dropdownList-${name}-item-${focusedItem.value}`
              : undefined
          }
          role="combobox"
        >
          {getShownValue(value)}
          {!hideChevron && (
            <div className="fill-background-10">
              {direction === 'up' ? (
                <ArrowUpIcon size={16} />
              ) : (
                <ArrowDownIcon size={16} />
              )}
            </div>
          )}
        </div>
        {error?.message && (
          <div className="text-status-critical">{error.message}</div>
        )}
        {createPortal(
          <DropdownList
            alignment={alignment}
            direction={direction}
            display={display}
            isOpen={isOpen}
            items={items}
            onSelect={(item: DropdownItem) => {
              ref.current?.focus();
              onChange(item.value);
            }}
            variant={variant}
            maxHeight={maxHeight}
            value={value}
            ref={listRef}
            innerFocusValue={focusedItem?.value ?? null}
            name={name}
          />,
          document.body
        )}
      </div>
    </>
  );
}

export function Dropdown<T extends FieldValues = FieldValues>({
  control,
  name,
  rules,
  ...props
}: DropdownProps & {
  control: Control<T>;
  name: FieldPath<T>;
  rules?: UseControllerProps<T, FieldPath<T>>['rules'];
}) {
  const {
    field: { value, onChange },
  } = useController({ name, control, rules });

  return (
    <DropdownInside value={value} name={name} {...props} onChange={onChange} />
  );
}
