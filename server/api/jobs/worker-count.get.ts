import prisma from '~/server/lib/prisma'

export default defineEventHandler(() => prisma.scrapeJob.count({
  where: {
    status: { in: ['RUNNING', 'CANCEL_REQUESTED'] },
    updatedAt: { gte: new Date(Date.now() - 30_000) }
  }
}))
