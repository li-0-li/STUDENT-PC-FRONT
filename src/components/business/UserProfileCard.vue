<script setup>
/**
 * 人物资料卡（★ 2026-12-03 新增，2026-12-07 按设计稿重做）
 *
 * 点击会话头像 / 群成员头像 / 作业实验布置教师头像后弹出。
 * 数据来自学生 PC 端自有接口 GET /api/v1/stu/users/{userId}/profile，
 * 字段全部来自现有数据库：头像、姓名/昵称、学院、编号（学生学号 / 教师工号）、
 * 学生专业班级或教师职称、手机号、角色。教师身份取自 biz_user_ext.user_role='teacher'，
 * 工号取自 biz_user_ext.user_no，职称取自 job_title/title。
 *
 * 「发信息」会直接创建/复用一对一会话，并跳到消息中心打开该会话。
 */
import { ref, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { getUserProfile } from '@/api/student/profile'
import { createConversation } from '@/api/student/message'
import { resolveAvatarUrl } from '@/utils/media'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  userId: { type: [Number, String], default: null },
  name: { type: String, default: '' },
  avatarUrl: { type: String, default: '' }
})
const emit = defineEmits(['update:modelValue'])

const router = useRouter()
const profile = ref(null)
const loading = ref(false)
const failed = ref(false)
const imgFailed = ref(false)
const sending = ref(false)

const visible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v)
})
const displayAvatar = computed(() => imgFailed.value ? '' : resolveAvatarUrl(profile.value?.avatar || props.avatarUrl || ''))
const isTeacher = computed(() => profile.value?.userRole === 'teacher')
const roleText = computed(() => {
  if (isTeacher.value) return '教师'
  if (profile.value?.userRole === 'student') return '学生'
  return '成员'
})
const dash = (v) => (v === null || v === undefined || String(v).trim() === '' ? '—' : String(v))
const displayName = computed(() => {
  if (!profile.value) return props.name || '平台用户'
  const name = isTeacher.value
    ? (profile.value.realName || profile.value.nickName)
    : (profile.value.nickName || profile.value.realName)
  return name || props.name || '平台用户'
})
const initial = computed(() => String(displayName.value || '?').slice(0, 1))
const idLabel = computed(() => (isTeacher.value ? '工号' : '学号'))
const teacherTitle = computed(() => dash(profile.value?.jobTitle || profile.value?.title))

watch(() => props.modelValue, (open) => {
  if (open) load()
})

async function load() {
  profile.value = null
  failed.value = false
  imgFailed.value = false
  if (!props.userId) return
  loading.value = true
  try {
    profile.value = (await getUserProfile(props.userId)) || null
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

/** 发信息：创建/复用一对一会话 → 跳消息中心并打开该会话 */
async function sendMessage() {
  if (!props.userId || sending.value) return
  sending.value = true
  try {
    const r = await createConversation({ targetUserId: props.userId, convType: 'direct' })
    visible.value = false
    await router.push({ name: 'StuMessages', query: { conv: r?.conversationId || '' } })
  } catch {
    ElMessage.error('发起会话失败，请稍后重试')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    class="profile-card"
    width="400px"
    :show-header="false"
    align-center
    :close-on-click-modal="true"
  >
    <div v-loading="loading" class="pc-body">
      <div class="pc-avatar" :class="{ 'no-img': !displayAvatar }">
        <img v-if="displayAvatar" :src="displayAvatar" alt="" @error="imgFailed = true" />
        <template v-else>{{ initial }}</template>
      </div>

      <div class="pc-name">{{ displayName }}</div>

      <div class="pc-info">
        <div>{{ idLabel }} {{ dash(profile?.userNo) }}</div>
        <div>学院 {{ dash(profile?.deptName) }}</div>
        <template v-if="isTeacher">
          <div v-if="teacherTitle !== '—'">职称 {{ teacherTitle }}</div>
        </template>
        <template v-else>
          <div>专业 {{ dash(profile?.majorName) }}</div>
          <div>班级 {{ dash(profile?.className) }}</div>
        </template>
        <div>手机号 {{ dash(profile?.phone) }}</div>
        <div>角色 {{ profile ? roleText : '成员' }}</div>
      </div>

      <div v-if="failed" class="pc-tip">资料加载失败，仅显示会话中的昵称</div>

      <el-button class="pc-send" type="primary" :loading="sending" @click="sendMessage">
        发信息
      </el-button>
    </div>
  </el-dialog>
</template>

<style scoped>
.profile-card :deep(.el-dialog__body) { padding: 0; }
.profile-card { border-radius: 24px; overflow: hidden; }
.pc-body { padding: 38px 28px 34px; text-align: center; }
.pc-avatar {
  width: 86px; height: 86px; margin: 0 auto 16px; border-radius: 50%;
  overflow: hidden; display: flex; align-items: center; justify-content: center;
  box-shadow: 0 0 0 4px #fff, 0 2px 12px rgba(15, 23, 42, .12);
  background: #fff;
}
.pc-avatar img { width: 100%; height: 100%; object-fit: cover; }
.pc-avatar.no-img { background: var(--brand-600); color: #fff; font-size: 32px; font-weight: 700; }
.pc-name { font-size: 22px; font-weight: 700; color: #16233a; margin-bottom: 18px; }
.pc-info { font-size: 14px; line-height: 2; color: #8a94a6; }
.pc-info > div { white-space: nowrap; }
.pc-tip { font-size: 12px; color: #e11d48; margin-top: 10px; }
.pc-send {
  margin-top: 22px; width: 88px; height: 36px; padding: 0;
  border-radius: 8px; background: #0d9488; border-color: #0d9488;
  color: #fff; font-size: 14px; font-weight: 600;
}
.pc-send:hover, .pc-send:focus { background: #0f766e; border-color: #0f766e; }
</style>

<style>
/* el-dialog 传送到 body，scoped 选择器不生效，这里用全局类隐藏关闭叉 */
.profile-card .el-dialog__headerbtn { display: none; }
</style>
