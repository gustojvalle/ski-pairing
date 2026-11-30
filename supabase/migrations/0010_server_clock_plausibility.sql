-- 0010: the implausible-movement check runs on the server's clock.
--
-- 0007 measured the time between two fixes with `captured_at`, which the
-- client supplies. Floors on "same second" and "clock running backwards" did
-- not close it: stamp fix A seven hours in the past, then send fix B from
-- anywhere stamped now, and the gap looks like a long-haul flight. B is fresh,
-- so it also passes the geofence.
--
-- `received_at` is when the database accepted the fix. Clients cannot set it
-- (the trigger overwrites it for client roles), so the only way to make a jump
-- look slow is to actually wait.
--
-- The accuracy allowance is also capped. A fix claiming 100 km of error is
-- already useless for the geofence (app.location_max_accuracy_m()), but 0007
-- still subtracted the full 100 km from the next jump.

alter table public.user_locations
  add column if not exists received_at timestamptz not null default now();

update public.user_locations set received_at = updated_at;

create or replace function app.user_locations_before_write() returns trigger
language plpgsql as $$
declare
  gap_seconds double precision;
  moved_m     double precision;
  slack_m     double precision;
  kmh         double precision;
begin
  -- Client roles never choose this timestamp. Maintenance roles (migrations,
  -- tests that age a fix) may, so the column stays writable for them.
  if current_user in ('anon', 'authenticated') then
    new.received_at := now();
  end if;

  if tg_op = 'UPDATE' then
    gap_seconds := extract(epoch from (new.received_at - old.received_at));
    moved_m     := st_distance(new.location, old.location);

    -- Only look at real jumps: GPS noise and slow drift are none of our
    -- business, and a long gap can legitimately contain a flight.
    if moved_m > 50000 and gap_seconds < 21600 then
      slack_m := least(new.accuracy_m, app.location_max_accuracy_m())
               + least(old.accuracy_m, app.location_max_accuracy_m());
      kmh := (moved_m - slack_m) / 1000.0 / (greatest(gap_seconds, 1) / 3600.0);
      if kmh > app.max_plausible_kmh() then
        raise exception 'implausible movement: % km in % s',
          round((moved_m / 1000)::numeric), round(gap_seconds::numeric)
          using errcode = 'SK422';
      end if;
    end if;

    new.previous_location    := old.location;
    new.previous_captured_at := old.captured_at;
  end if;
  return new;
end
$$;

-- Now on INSERT too, so a client cannot write received_at on the first fix.
drop trigger if exists user_locations_before_write on public.user_locations;
create trigger user_locations_before_write before insert or update on public.user_locations
  for each row execute function app.user_locations_before_write();

-- The trigger calls this as the invoking role (it is not SECURITY DEFINER).
grant execute on function app.location_max_accuracy_m() to authenticated;
