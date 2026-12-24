'use client';

/** One big button per option. `value` is the position, or undefined before a choice. */
export function Choices({ name, legend, hint, options, value, onChange, disabled }: {
  name: string; legend: string; hint?: string; options: string[]; value?: number; onChange(value: number): void; disabled?: boolean;
}) {
  return (
    <fieldset className="choices" disabled={disabled}>
      <legend>{legend}</legend>
      {hint && <p className="hint">{hint}</p>}
      <div className="choice-row">
        {options.map((option, i) => (
          <label key={option} className="choice">
            <input type="radio" name={name} checked={value === i} onChange={() => onChange(i)} />
            <span>{option}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
