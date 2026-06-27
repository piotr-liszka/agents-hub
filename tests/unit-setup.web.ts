// Frontend (jsdom) spec setup. Registers the jest-axe `toHaveNoViolations`
// matcher so accessibility assertions work in any web spec.
import 'jest-axe/extend-expect';
