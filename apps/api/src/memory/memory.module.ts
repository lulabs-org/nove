import { Module } from '@nestjs/common';
import { PrismaModule } from '@/prisma/prisma.module';
import { MemoryService } from './memory.service';
import { ProjectDecisionMemoryController } from './project-decision-memory.controller';

@Module({
  imports: [PrismaModule],
  controllers: [ProjectDecisionMemoryController],
  providers: [MemoryService],
  exports: [MemoryService],
})
export class MemoryModule {}
