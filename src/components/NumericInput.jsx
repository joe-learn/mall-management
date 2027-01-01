import { sanitizeDecimalInput, toLatinDigits } from '../utils/numbers'

export default function NumericInput({ value, onValueChange, style, ...rest }) {
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      lang="en"
      dir="ltr"
      autoComplete="off"
      value={toLatinDigits(value ?? '')}
      onChange={e => onValueChange(sanitizeDecimalInput(e.target.value))}
      style={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums', ...style }}
    />
  )
}
