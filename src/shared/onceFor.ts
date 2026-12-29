/** Works something out once for each object, for as long as somebody has it. Only for what is never changed in place, such as a Model. */
export function onceFor<From extends object, Made>(make: (from: From) => Made): (from: From) => Made {
  const known = new WeakMap<From, { made: Made }>()
  return (from) => {
    const { made } = known.get(from) ?? { made: make(from) }
    known.set(from, { made })
    return made
  }
}
