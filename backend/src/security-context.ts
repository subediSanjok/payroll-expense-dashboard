import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool, PoolClient } from "pg";

export type SecurityContext = {
  workspaceId: string;
  userId: string;
  role: string;
  employeeId: string | null;
  entityIds: string[];
  allEntities: boolean;
};

const securityContext = new AsyncLocalStorage<SecurityContext>();

export function withSecurityContext<T>(context: SecurityContext, action: () => T): T {
  return securityContext.run(context, action);
}

export function getSecurityContext() {
  return securityContext.getStore();
}

async function applyContext(client: PoolClient) {
  const context = getSecurityContext();
  await client.query(
    `SELECT
       set_config('app.workspace_id', $1, true),
       set_config('app.user_id', $2, true),
       set_config('app.role', $3, true),
       set_config('app.employee_id', $4, true),
       set_config('app.entity_ids', $5, true),
       set_config('app.all_entities', $6, true)`,
    [
      context?.workspaceId ?? "",
      context?.userId ?? "",
      context?.role ?? "",
      context?.employeeId ?? "",
      context?.entityIds.join(",") ?? "",
      context?.allEntities ? "true" : "false"
    ]
  );
}

export function createTenantAwarePool<T extends Pick<Pool, "query" | "connect">>(pool: T): T {
  return new Proxy(pool, {
    get(target, property, receiver) {
      if (property === "query") {
        return async (...args: unknown[]) => {
          const client = await target.connect();
          try {
            await client.query("BEGIN");
            await applyContext(client);
            const result = await client.query(
              args[0] as string,
              args[1] as unknown[] | undefined
            );
            await client.query("COMMIT");
            return result;
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally {
            client.release();
          }
        };
      }

      if (property === "connect") {
        return async () => {
          const client = await target.connect() as PoolClient;
          let transactionStarted = false;
          return new Proxy(client, {
            get(clientTarget, clientProperty, clientReceiver) {
              if (clientProperty === "query") {
                return async (...queryArgs: unknown[]) => {
                  const statement = queryArgs[0];
                  if (typeof statement === "string" && /^\s*BEGIN\b/i.test(statement)) {
                    const result = await clientTarget.query(statement);
                    await applyContext(clientTarget);
                    transactionStarted = true;
                    return result;
                  }
                  const result = await clientTarget.query(
                    statement as string,
                    queryArgs[1] as unknown[] | undefined
                  );
                  if (typeof statement === "string" && /^\s*(COMMIT|ROLLBACK)\b/i.test(statement)) {
                    transactionStarted = false;
                  }
                  return result;
                };
              }
              if (clientProperty === "release") {
                return () => {
                  if (transactionStarted) {
                    void clientTarget.query("ROLLBACK").finally(() => clientTarget.release());
                    return;
                  }
                  return clientTarget.release();
                };
              }
              return Reflect.get(clientTarget, clientProperty, clientReceiver);
            }
          });
        };
      }
      return Reflect.get(target, property, receiver);
    }
  });
}
