import prisma from '~/server/lib/prisma'
export default defineEventHandler(() => prisma.scrapeJob.findMany({ where: { type: 'DOWNLOAD_ARCHIVE' }, orderBy: { createdAt: 'desc' }, take: 100, include: { novel: { select: { slug: true, titleOriginal: true } } } }))
