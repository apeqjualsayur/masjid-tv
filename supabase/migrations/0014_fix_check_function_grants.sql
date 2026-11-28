-- =====================================================================
-- Masjid View — fix for 0013: AJK could not save ANY slide
-- ("Tidak dapat disimpan: permission denied for function valid_ajk/valid_recurrence").
--
-- 0013 revoked EXECUTE on valid_ajk / valid_recurrence from authenticated, but the slides CHECK
-- constraints slides_ajk_shape / slides_recurrence_shape call them, and Postgres checks a CHECK
-- expression's function privileges as the role doing the INSERT/UPDATE (for every row, whatever the
-- template). The R2 test ran as the owner in the SQL Editor, so it passed.
--
-- valid_ajk / valid_recurrence are pure validators (immutable SQL, read no table, return a boolean),
-- so granting them is safe. bundle_kuliah (security definer, reads slides) stays revoked.
-- =====================================================================

begin;

grant execute on function public.valid_ajk(jsonb), public.valid_recurrence(jsonb) to authenticated;

commit;

-- Verify (run separately; expected: true, true, false):
-- select has_function_privilege('authenticated', 'public.valid_ajk(jsonb)', 'execute'),
--        has_function_privilege('authenticated', 'public.valid_recurrence(jsonb)', 'execute'),
--        has_function_privilege('authenticated', 'public.bundle_kuliah(uuid)', 'execute');
