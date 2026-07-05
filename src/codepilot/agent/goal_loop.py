"""Goal Mode 常量与循环逻辑。"""

GOAL_ACHIEVED_MARKER = "<GOAL_ACHIEVED/>"

CONTINUATION_PROMPT = (
    "Continue working toward the goal. "
    "When the goal is fully achieved, respond with {marker}.\n\n"
    "IMPORTANT: Only use {marker} when you are CERTAIN the goal is 100% complete."
)
