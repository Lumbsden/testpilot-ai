import { useId } from 'react';

export interface SelectionOption {
  value: string;
  label: string;
}

export default function SelectionChecklist({
  legend,
  options,
  selected,
  onChange,
  selectionLimit,
  emptyMessage = 'No hay elementos disponibles.',
  disabled = false
}: {
  legend: string;
  options: SelectionOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
  selectionLimit?: number;
  emptyMessage?: string;
  disabled?: boolean;
}) {
  const id = useId();

  function toggle(value: string, checked: boolean) {
    if (checked) {
      if (selectionLimit === 1) {
        onChange([value]);
        return;
      }
      onChange([...selected, value]);
      return;
    }
    onChange(selected.filter(item => item !== value));
  }

  return (
    <fieldset className="qa-selection-list" disabled={disabled}>
      <legend>{legend}</legend>
      <span className="qa-selection-count" role="status" aria-live="polite">
        {selectionLimit === 1
          ? selected.length ? '1 elemento seleccionado' : 'Selecciona un elemento'
          : `${selected.length} elementos seleccionados`}
      </span>
      {options.length === 0 ? (
        <p className="qa-selection-empty">{emptyMessage}</p>
      ) : (
        <div className="qa-selection-options">
          {options.map((option, index) => (
            <label className="qa-selection-option" key={option.value} htmlFor={`${id}-${index}`}>
              <input
                id={`${id}-${index}`}
                type="checkbox"
                checked={selected.includes(option.value)}
                onChange={event => toggle(option.value, event.currentTarget.checked)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
