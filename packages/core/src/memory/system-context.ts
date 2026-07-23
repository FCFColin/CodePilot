import { Context, Effect, Layer, Ref, Scope, Schema } from 'effect';
export type ID = string & { readonly __brand: unique symbol };
export const makeId = (s: string): ID => s as ID;
