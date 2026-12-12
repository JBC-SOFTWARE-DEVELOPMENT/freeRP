export function check(valid, message) {
  if (!valid) throw Object.assign(new Error(message), { status: 400 })
}

export function text(value, field, required = true) {
  check(typeof value === 'string' && value.length <= 120 && !/[\x00-\x1f\x7f]/u.test(value),
    `Use up to 120 characters on one line for ${field}.`)
  check(!required || value.trim(), `Enter a value for ${field}.`)
  return value.trim()
}

export function integer(value, field, min = 1, max = Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(value) && value >= min && value <= max,
    `Use a whole number between ${min} and ${max} for ${field}.`)
  return value
}
