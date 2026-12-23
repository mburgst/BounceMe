type Choice = { id: string } & ({ label: string } | { name: string });

/** The app's option catalogues never change after mounting. Use native
 * option text and leave selection, resets and events to Svelte's binding. */
export function staticOptions(items: readonly Choice[]) {
  return (select: HTMLSelectElement) => {
    const options = items.map(item => new Option('label' in item ? item.label : item.name, item.id));
    select.replaceChildren(...options);
  };
}
