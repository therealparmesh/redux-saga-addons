import type { Action, TakeableChannel } from "redux-saga";
import type { ActionPattern, ForkEffect } from "redux-saga/effects";

export type KeySelector<Item, Key> = (item: Item) => Key extends PromiseLike<unknown> ? never : Key;

export function takeLatestPerKey<Item extends Action, Key, Args extends unknown[]>(
  pattern: ActionPattern<Item>,
  worker: (...args: [...Args, Item]) => unknown,
  keySelector: KeySelector<Item, Key>,
  ...args: Args
): ForkEffect<never>;

export function takeLatestPerKey<Item, Key, Args extends unknown[]>(
  channel: TakeableChannel<Item>,
  worker: (...args: [...Args, Item]) => unknown,
  keySelector: KeySelector<Item, Key>,
  ...args: Args
): ForkEffect<never>;

export function takeLeadingPerKey<Item extends Action, Key, Args extends unknown[]>(
  pattern: ActionPattern<Item>,
  worker: (...args: [...Args, Item]) => unknown,
  keySelector: KeySelector<Item, Key>,
  ...args: Args
): ForkEffect<never>;

export function takeLeadingPerKey<Item, Key, Args extends unknown[]>(
  channel: TakeableChannel<Item>,
  worker: (...args: [...Args, Item]) => unknown,
  keySelector: KeySelector<Item, Key>,
  ...args: Args
): ForkEffect<never>;
