import type { CategoryId } from "./types.ts";

export interface Category {
  id: CategoryId;
  name: string;
  /** Essential spending is never suggested as a cut. */
  essential: boolean;
  income?: boolean;
}

export const CATEGORIES: Category[] = [
  { id: "housing", name: "Moradia", essential: true },
  { id: "utilities", name: "Contas da casa", essential: true },
  { id: "groceries", name: "Mercado", essential: true },
  { id: "dining", name: "Restaurantes e delivery", essential: false },
  { id: "transport", name: "Transporte", essential: false },
  { id: "health", name: "Saúde", essential: true },
  { id: "personal", name: "Cuidados pessoais", essential: false },
  { id: "shopping", name: "Compras", essential: false },
  { id: "subscriptions", name: "Assinaturas", essential: false },
  { id: "work", name: "Trabalho e nuvem", essential: false },
  { id: "education", name: "Educação", essential: true },
  { id: "entertainment", name: "Lazer", essential: false },
  { id: "travel", name: "Viagem", essential: false },
  { id: "family", name: "Família e presentes", essential: false },
  { id: "fees", name: "Tarifas e impostos", essential: false },
  { id: "other", name: "Sem categoria", essential: false },
  { id: "salary", name: "Salário", essential: true, income: true },
  { id: "income", name: "Outras receitas", essential: true, income: true },
];

const byId = new Map(CATEGORIES.map((category) => [category.id, category]));
const fallback = CATEGORIES.find((category) => category.id === "other") as Category;

export const category = (id: CategoryId): Category => byId.get(id) ?? fallback;
export const CATEGORY_IDS = CATEGORIES.map((item) => item.id) as [CategoryId, ...CategoryId[]];
