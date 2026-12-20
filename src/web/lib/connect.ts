import { toast } from "sonner";
import { api, report } from "./data.ts";

/**
 * Opens Pluggy Connect. With an item id it reconnects that bank instead of adding a new one.
 * The widget is loaded only when needed, so it costs nothing on a normal visit.
 */
export async function connectBank(
  options: { itemId?: string; sandbox?: boolean; owner?: string } = {},
) {
  try {
    const { accessToken } = await api<{ accessToken: string }>(
      "connect-token",
      options.itemId ? { itemId: options.itemId } : {},
    );
    const { PluggyConnect } = await import("pluggy-connect-sdk");
    const widget = new PluggyConnect({
      connectToken: accessToken,
      updateItem: options.itemId,
      includeSandbox: options.sandbox ?? false,
      language: "pt",
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      countries: ["BR"],
      onSuccess: async ({ item }) => {
        toast("Conectado. Buscando um ano de transações em segundo plano.");
        try {
          const result = await api<{ errors: string[] }>("connected", {
            id: item.id,
            owner: options.owner,
          });
          if (result.errors.length) report(new Error(result.errors[0]));
        } catch (error) {
          report(error);
        }
      },
      onError: ({ message }) => void toast.error(message),
    });
    await widget.init();
  } catch (error) {
    report(error);
  }
}

export async function syncNow() {
  try {
    const result = await api<{ connections: number; errors: string[] }>("sync", {});
    if (result.errors.length) report(new Error(result.errors[0]));
    else if (result.connections === 0)
      toast("Nenhum banco conectado ainda. Conecte um em Ajustes.");
    else
      toast(
        `${result.connections} ${result.connections === 1 ? "conexão atualizada" : "conexões atualizadas"}`,
      );
  } catch (error) {
    report(error);
  }
}
