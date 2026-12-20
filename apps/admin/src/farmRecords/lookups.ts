import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';

interface AnimalOption {
  id: string;
  tagNumber: string;
  classLabel: string | null;
  name: string | null;
  sex: string;
}
interface GroupOption {
  id: string;
  name: string;
}
interface ProductOption {
  id: string;
  nameAr: string;
  nameEn: string;
}

export interface Lookups {
  animals: AnimalOption[];
  groups: GroupOption[];
  products: ProductOption[];
  /** The farm number an animal is known by. An identifier, never formatted as a number. */
  animalLabel: (id: string) => string;
  groupName: (id: string) => string;
}

/** The farm's animals, pens and the product library, for pickers and for naming ids in tables. */
export function useLookups(farmId: string): Lookups {
  const base = `/v1/farms/${farmId}`;
  const animals = useQuery({
    queryKey: ['admin', 'farm', farmId, 'lookup', 'animals'],
    queryFn: () => apiClient.get<{ animals: AnimalOption[] }>(`${base}/animals?limit=200`),
  });
  const groups = useQuery({
    queryKey: ['admin', 'farm', farmId, 'lookup', 'groups'],
    queryFn: () => apiClient.get<{ groups: GroupOption[] }>(`${base}/groups`),
  });
  const products = useQuery({
    queryKey: ['admin', 'farm', farmId, 'lookup', 'products'],
    queryFn: () => apiClient.get<{ products: ProductOption[] }>(`${base}/health/products`),
  });
  const animalList = animals.data?.animals ?? [];
  const groupList = groups.data?.groups ?? [];
  const byAnimal = new Map(animalList.map((a) => [a.id, a]));
  const byGroup = new Map(groupList.map((g) => [g.id, g]));
  return {
    animals: animalList,
    groups: groupList,
    products: products.data?.products ?? [],
    animalLabel: (id) => {
      const animal = byAnimal.get(id);
      if (!animal) return id.slice(0, 8);
      const label = animal.classLabel ?? animal.tagNumber;
      return animal.name ? `${label} · ${animal.name}` : label;
    },
    groupName: (id) => byGroup.get(id)?.name ?? id.slice(0, 8),
  };
}
