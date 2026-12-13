import { useQuery } from "@tanstack/react-query";
import { useUser } from "@/contexts/UserContext";
import { lookupTables } from "@/lib/db/lookup-db";

/**
 * The clinic's glasses type list for the order card, in the order the entries were added.
 * Undefined while loading or when the list cannot be read, so the card keeps the built-in types.
 */
export function useGlassesTypeNames(): string[] | undefined {
  const { currentClinic } = useUser();
  const clinicId = currentClinic?.id;
  const { data } = useQuery({
    queryKey: ["lookup", clinicId, "glassesType"],
    queryFn: () => lookupTables.glassesType.getAll(clinicId),
    enabled: Boolean(clinicId),
    retry: 1,
  });
  return data ? [...data].sort((a, b) => (a.id ?? 0) - (b.id ?? 0)).map((item) => item.name) : undefined;
}
