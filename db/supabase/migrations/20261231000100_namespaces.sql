-- DESIGN DRAFT. Do not deploy to a production database.
begin;
create schema studio;
create schema api;
revoke all on schema studio, api from public, anon, authenticated;
create domain studio.instant as timestamptz check (isfinite(value));
create domain studio.exact as numeric(30,12) check (value::text <> 'NaN');
create domain studio.money as numeric(38,12) check (value::text <> 'NaN');
create domain studio.currency as text check (value ~ '^[A-Z]{3}$');
create domain studio.sha256 as text check (value ~ '^[0-9a-f]{64}$');
commit;
