import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** Opens the searchable filter "<label>: …" and picks an option; optionally types into its search box first. */
export async function chooseFilter(user: UserEvent, label: string, option: string | RegExp, typed?: string) {
  await user.click(screen.getByRole('button', { name: new RegExp(`^${label}: `) }));
  const list = await screen.findByRole('listbox', { name: label });
  if (typed !== undefined) await user.type(screen.getByRole('combobox', { name: new RegExp(label) }), typed);
  await user.click(within(list).getByRole('option', { name: option }));
}
