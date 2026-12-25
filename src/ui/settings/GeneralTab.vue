<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { NOTIFY_EVENT_IDS, NOTIFY_EVENTS, type LaneId, type NotifyEvent, type TrayCount } from '../../core/settings'
import { acceleratorFrom, shortcutLabel } from '../../core/shortcut'
import { EVENTS, LANE_LABELS, LANE_ORDER, SECTION_TITLES } from '../../lanes'
import Banner from '../components/Banner.vue'
import Group from '../components/Group.vue'
import Toggle from '../components/Toggle.vue'
import Advanced from './Advanced.vue'
import SettingRow from './SettingRow.vue'
import { toggleIn, useSettings } from './context'

const { state, save, updates, changeLaunchAtLogin, openNotificationSettings } = useSettings()
const INTERVALS = [1, 2, 5, 10, 15, 30]
const REMINDERS = [1, 2, 5, 10]
const LANES: { id: LaneId; label: string; hint: string }[] = [
  { id: 'incoming', label: LANE_LABELS.incoming, hint: 'Pull requests and issues waiting on you' },
  { id: 'outgoing', label: LANE_LABELS.outgoing, hint: 'Your checks, deploys and production errors' },
  { id: 'agents', label: LANE_LABELS.agents, hint: 'Coding agent sessions, and a nudge when one needs your permission or an answer' },
]
const agentsOn = computed(() => state.settings.lanes.includes('agents'))
const shownLanes = computed(() => LANES.filter((lane) => state.settings.lanes.includes(lane.id)))
const events = computed(() => NOTIFY_EVENT_IDS.filter((event) => state.settings.lanes.includes(NOTIFY_EVENTS[event])))
const isHidden = (event: NotifyEvent) => EVENTS[event].kinds.every((kind) => state.settings.hiddenKinds.includes(kind))
const clock = (event: Event) => (event.target as HTMLInputElement).value
const checked = (event: Event) => (event.target as HTMLInputElement).checked
const isLastLane = (id: LaneId) => state.settings.lanes.length === 1 && state.settings.lanes[0] === id
const recording = ref(false)

function record(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Escape') return stopRecording()
  const accelerator = acceleratorFrom(event)
  if (!accelerator) return
  stopRecording()
  save({ nextAgentShortcut: accelerator })
}

function toggleRecording() {
  if (recording.value) stopRecording()
  else startRecording()
}

function startRecording() {
  recording.value = true
  window.addEventListener('keydown', record, true)
  window.addEventListener('blur', stopRecording)
}

function stopRecording() {
  recording.value = false
  window.removeEventListener('keydown', record, true)
  window.removeEventListener('blur', stopRecording)
}

onUnmounted(stopRecording)
</script>

<template>
  <Group label="Tabs">
    <SettingRow v-for="lane in LANES" :key="lane.id" :label="lane.label" :hint="lane.hint">
      <Toggle
        :label="lane.label"
        :model-value="state.settings.lanes.includes(lane.id)"
        :disabled="isLastLane(lane.id)"
        @update:model-value="save({ lanes: toggleIn(state.settings.lanes, lane.id, $event) as LaneId[] })"
      />
    </SettingRow>
  </Group>

  <Group label="Notifications" hint="The menu bar counts the same things">
    <SettingRow label="Send notifications" hint="When off, the menu bar still counts what is on below">
      <Toggle label="Send notifications" :model-value="state.settings.notifications" @update:model-value="save({ notifications: $event })" />
    </SettingRow>
    <SettingRow v-for="event in events" :key="event" :label="EVENTS[event].label" :hint="isHidden(event) ? 'Hidden in Advanced → Sections' : undefined">
      <Toggle
        :label="EVENTS[event].label"
        :model-value="state.settings.notifyEvents.includes(event) && !isHidden(event)"
        :disabled="isHidden(event)"
        @update:model-value="save({ notifyEvents: toggleIn(state.settings.notifyEvents, event, $event) as NotifyEvent[] })"
      />
    </SettingRow>
  </Group>
  <Banner
    v-if="state.notificationsBlocked && state.settings.notifications"
    tone="warning"
    text="macOS is blocking Hither's notifications"
    detail="Turn on Allow notifications for Hither in System Settings."
    class="flush"
  >
    <template #action>
      <button class="button" @click="openNotificationSettings()">Open System Settings</button>
    </template>
  </Banner>

  <Group>
    <SettingRow label="Refresh every">
      <select :value="state.settings.refreshMinutes" @change="save({ refreshMinutes: Number(($event.target as HTMLSelectElement).value) })">
        <option v-for="minutes in INTERVALS" :key="minutes" :value="minutes">{{ minutes }} min</option>
        <option v-if="!INTERVALS.includes(state.settings.refreshMinutes)" :value="state.settings.refreshMinutes">
          {{ state.settings.refreshMinutes }} min
        </option>
      </select>
    </SettingRow>
    <SettingRow v-if="agentsOn" label="Menu bar count">
      <select :value="state.settings.trayCount" @change="save({ trayCount: ($event.target as HTMLSelectElement).value as TrayCount })">
        <option value="agents">Agents waiting on you</option>
        <option value="all">Everything chosen above</option>
      </select>
    </SettingRow>
    <SettingRow v-if="agentsOn" label="Remind about a waiting agent" hint="Once, when an agent has waited this long">
      <select :value="state.settings.waitingReminderMinutes" @change="save({ waitingReminderMinutes: Number(($event.target as HTMLSelectElement).value) })">
        <option :value="0">Never</option>
        <option v-for="minutes in REMINDERS" :key="minutes" :value="minutes">After {{ minutes }} min</option>
        <option v-if="state.settings.waitingReminderMinutes > 0 && !REMINDERS.includes(state.settings.waitingReminderMinutes)" :value="state.settings.waitingReminderMinutes">
          After {{ state.settings.waitingReminderMinutes }} min
        </option>
      </select>
    </SettingRow>
    <SettingRow v-if="agentsOn" label="Go to the next waiting agent" hint="Works in any app; press again for the next agent">
      <button class="button" :class="{ primary: recording }" @click="toggleRecording">
        {{ recording ? 'Type a shortcut…' : state.settings.nextAgentShortcut ? shortcutLabel(state.settings.nextAgentShortcut) : 'Off' }}
      </button>
      <button v-if="state.settings.nextAgentShortcut && !recording" class="button" @click="save({ nextAgentShortcut: '' })">Turn off</button>
    </SettingRow>
    <SettingRow label="Open at login">
      <Toggle
        label="Open at login"
        :model-value="state.launchAtLogin ?? false"
        :disabled="state.launchAtLogin === undefined"
        @update:model-value="changeLaunchAtLogin($event)"
      />
    </SettingRow>
    <SettingRow
      :label="`Hither ${updates.state.current ?? '…'}`"
      :hint="
        updates.state.checking
          ? 'Checking…'
          : updates.state.available
            ? `${updates.state.available.version} is available`
            : updates.state.checkedAt
              ? 'Up to date'
              : undefined
      "
    >
      <button class="button" :disabled="updates.state.checking" @click="updates.checkNow()">Check now</button>
      <button v-if="updates.state.available" class="button primary" :disabled="updates.state.installing" @click="updates.install()">
        {{ updates.state.installing ? 'Installing…' : 'Install and restart' }}
      </button>
    </SettingRow>
  </Group>
  <Banner v-if="updates.state.error" tone="error" :error="updates.state.error" class="flush" />

  <Advanced summary="Quiet hours, sections">
    <Group>
      <SettingRow label="Quiet hours" hint="No notifications in this window">
        <input
          type="time"
          aria-label="Quiet hours start"
          :value="state.settings.quietStart"
          :disabled="!state.settings.notifications || !state.settings.quietHours"
          @change="clock($event) && save({ quietStart: clock($event) })"
        />
        <span class="dash">–</span>
        <input
          type="time"
          aria-label="Quiet hours end"
          :value="state.settings.quietEnd"
          :disabled="!state.settings.notifications || !state.settings.quietHours"
          @change="clock($event) && save({ quietEnd: clock($event) })"
        />
        <Toggle
          label="Quiet hours"
          :model-value="state.settings.quietHours"
          :disabled="!state.settings.notifications"
          @update:model-value="save({ quietHours: $event })"
        />
      </SettingRow>
    </Group>

    <Group label="Sections">
      <SettingRow v-for="lane in shownLanes" :key="lane.id" :label="lane.label" stacked>
        <div class="kinds">
          <label v-for="kind in LANE_ORDER[lane.id]" :key="kind" class="check">
            <input
              type="checkbox"
              :checked="!state.settings.hiddenKinds.includes(kind)"
              @change="save({ hiddenKinds: toggleIn(state.settings.hiddenKinds, kind, !checked($event)) })"
            />
            {{ SECTION_TITLES[kind] ?? kind }}
          </label>
        </div>
      </SettingRow>
    </Group>
  </Advanced>
</template>

<style scoped>
.kinds {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 12px;
}

.check {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
}

.dash {
  color: var(--fg-3);
}

.flush {
  margin: -6px 0 14px;
}
</style>
