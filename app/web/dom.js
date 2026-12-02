// Small DOM helpers. Text always goes in as a text node or through textContent, never inner HTML.
import { truncate } from './model.js'

export const $ = (id) => document.getElementById(id)

// Builds an element from attributes and children. Strings become text nodes; nulls and false are skipped.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

export function setStatus(id, text) {
  $(id).textContent = text ?? ''
}

export function describeError(err) {
  return truncate(err?.message || 'Something went wrong', 200)
}
