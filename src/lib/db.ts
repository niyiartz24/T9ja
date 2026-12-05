import { PrismaClient } from "@prisma/client";
import { retryTransient, withPoolDefaults } from "@/lib/db-resilience";

const READS = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy"]);

function create(): PrismaClient {
  const base = new PrismaClient({ datasourceUrl: withPoolDefaults(process.env.DATABASE_URL) });
  // Reads that hit a brief connection problem are retried twice. Writes are never retried, so nothing can be done twice.
  const extended = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ operation, args, query }) {
          return READS.has(operation) ? retryTransient(() => query(args)) : query(args);
        },
      },
    },
  });
  return extended as unknown as PrismaClient;
}

const g = globalThis as unknown as { prisma?: PrismaClient };
export const db = g.prisma ?? create();
if (process.env.NODE_ENV !== "production") g.prisma = db;
