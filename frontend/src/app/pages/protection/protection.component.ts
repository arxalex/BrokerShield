import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProtectionStepDto } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-protection-page',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './protection.component.html',
  styleUrl: './protection.component.css',
})
export class ProtectionComponent {
  private readonly api = inject(ApiService);
  readonly state = inject(AppStateService);

  readonly filter = signal<'all' | 'priority' | 'completed'>('all');

  readonly allSteps = computed<ProtectionStepDto[]>(() => this.state.breachState()?.protectionPlan ?? []);

  readonly completedCount = computed(() => this.allSteps().filter((s) => s.completed).length);

  readonly priorityRemainingCount = computed(
    () => this.allSteps().filter((s) => s.priority === 'High' && !s.completed).length,
  );

  readonly remainingCount = computed(() => this.allSteps().filter((s) => !s.completed).length);

  readonly filteredSteps = computed(() => {
    const mode = this.filter();
    const steps = this.allSteps();
    if (mode === 'priority') return steps.filter((s) => s.priority === 'High' && !s.completed);
    if (mode === 'completed') return steps.filter((s) => s.completed);
    return steps;
  });

  toggleStep(stepId: string, completed: boolean): void {
    this.api.toggleProtectionStep(stepId, completed).subscribe({
      next: (breachState) => this.state.breachState.set(breachState),
      error: (err) => this.state.flashError(err, 'Failed to update protection step.'),
    });
  }
}
