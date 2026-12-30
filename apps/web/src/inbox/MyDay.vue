<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { CalendarClock, CalendarRange, List } from '@lucide/vue';
import { useScopeTasks, type TaskView } from '../tasks';
import type { ViewOptions, ViewProps } from '../views';
import { Button } from '../ui';
import { localToday } from '../views/filter';
import TaskListView from '../views/list/TaskListView.vue';
import { dayBlocks, MY_DAY_FILTER, planFor } from './myDay';
import RadarPanel from './RadarPanel.vue';

const DayPlan = defineAsyncComponent(() => import('./DayPlan.vue'));

// «My day» tab of «My work» (PLNRAPP-864, PLNRAPP-868): the List of the level's projects with the «My day»
// filter in the blocks «Today / Tomorrow / Later»; the rows follow the level's List settings (fields, their
// order, density — the «View» menu of the tab changes them); its grouping, sorting and Me Mode are not applied
const props = defineProps<{
  projectId: string;
  scope: NonNullable<ViewProps['scope']>;
  options: ViewOptions;
}>();
const { t } = useI18n();
const tasks = useScopeTasks(() => props.scope.projectIds);
const source = computed(() => ({ tasks: tasks.value }));
const settings = computed(() => ({
  options: { ...props.options, me: null },
  update: (patch: Partial<ViewOptions>) => Object.assign(props.options, patch),
}));
const blocks = (list: TaskView[]) => dayBlocks(list, (b) => t(`myDay.${b}`));
// «All for tomorrow»: the whole «Today» block, overdue included
const allToTomorrow = (list: TaskView[]) =>
  Promise.all(list.map((x) => planFor(x.id, localToday(1))));
// «Plan my day» (PLNRAPP-936): the day laid out in time slots instead of the list; the choice is remembered
const PLAN_KEY = 'planar.myDay.plan';
const planning = ref(localStorage.getItem(PLAN_KEY) === '1');
watch(planning, (v) => localStorage.setItem(PLAN_KEY, v ? '1' : '0'));
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex justify-end px-3 pt-2">
      <Button
        size="sm"
        :variant="planning ? 'secondary' : 'primary'"
        :aria-pressed="planning"
        data-testid="my-day-plan"
        @click="planning = !planning"
        ><component :is="planning ? List : CalendarRange" :size="14" aria-hidden="true" />{{
          planning ? t('myDay.list') : t('myDay.plan')
        }}</Button
      >
    </div>
    <!-- PLNRAPP-935: the risk radar above the day's list -->
    <RadarPanel :project-ids="scope.projectIds" />
    <DayPlan v-if="planning" class="min-h-0 flex-1" :tasks="tasks ?? []" />
    <TaskListView
      v-else
      class="min-h-0 flex-1"
      data-testid="my-day"
      :source="source"
      :settings="settings"
      :project-id="projectId"
      :filter="MY_DAY_FILTER"
      :scope="scope"
      :groups="blocks"
      :dnd="false"
      :quick-create="false"
    >
      <template #group-actions="{ group }">
        <Button
          v-if="group.key === 'today' && group.tasks.length"
          size="sm"
          variant="ghost"
          data-testid="my-day-all-tomorrow"
          @click="allToTomorrow(group.tasks)"
          ><CalendarClock :size="14" aria-hidden="true" />{{ t('myDay.allToTomorrow') }}</Button
        >
      </template>
    </TaskListView>
  </div>
</template>
