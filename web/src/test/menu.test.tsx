import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Combobox, Select, type MenuOption } from '../components/Menu';

const FRUIT: MenuOption[] = [
  { value: 'a', label: 'Apple' },
  { value: 'b', label: 'Banana' },
  { value: 'c', label: 'Cherry', hint: 'Seasonal' }
];

function ControlledSelect({ onChange }: { onChange?: (v: string) => void }) {
  const [v, setV] = useState('a');
  return (
    <>
      <label htmlFor="fruit">Fruit</label>
      <Select id="fruit" value={v} options={FRUIT} onChange={x => (setV(x), onChange?.(x))} />
    </>
  );
}

describe('Select', () => {
  it('is a labelled combobox that opens a listbox with the current choice marked', () => {
    render(<ControlledSelect />);
    const box = screen.getByRole('combobox', { name: 'Fruit' });
    expect(box.textContent).toBe('Apple');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(box);
    expect(box.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('option', { name: 'Apple' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: /Cherry/ }).textContent).toContain('Seasonal');
  });

  it('works from the keyboard: arrows, Enter, Escape, and type-ahead', () => {
    const onChange = vi.fn();
    render(<ControlledSelect onChange={onChange} />);
    const box = screen.getByRole('combobox', { name: 'Fruit' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box.getAttribute('aria-activedescendant')).toMatch(/-0$/);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('b');
    expect(box.textContent).toBe('Banana');
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(box, { key: 'c' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('c');
  });
});

function ControlledCombobox() {
  const [v, setV] = useState('');
  return (
    <>
      <label htmlFor="place">Place</label>
      <Combobox id="place" value={v} options={FRUIT} onChange={setV} empty="Nothing matches" />
    </>
  );
}

describe('Combobox', () => {
  it('filters as you type, bolds the match, and picks with the keyboard', () => {
    render(<ControlledCombobox />);
    const input = screen.getByRole('combobox', { name: 'Place' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'an' } });
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Banana']);
    expect(screen.getByRole('option').querySelector('b')?.textContent).toBe('an');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('Banana');
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.change(input, { target: { value: 'kiwi' } });
    expect(screen.getByText('Nothing matches')).toBeTruthy();
  });
});

describe('Closing', () => {
  it('closes when you press anywhere else, even without a blur', () => {
    render(
      <>
        <ControlledSelect />
        <button type="button">Elsewhere</button>
      </>
    );
    fireEvent.click(screen.getByRole('combobox', { name: 'Fruit' }));
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole('option', { name: 'Banana' }));
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
