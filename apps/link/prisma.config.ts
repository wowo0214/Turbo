import { definePrismaConfig } from '@prisma/cli-engine'
import { defineConfig } from '@prisma/orm-postgres/config'
import { config } from 'dotenv'

config({ path: '.env.local', quiet: true })

export default definePrismaConfig({
  orm: defineConfig({
    contract: './app/prisma/contract.prisma',
    migrations: { dir: './app/prisma/migrations' },
    db: { connection: process.env['LINK_CATALOG_DATABASE_URL']! },
  }),
})
