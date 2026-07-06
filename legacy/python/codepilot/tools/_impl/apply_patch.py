import sys
import codepilot_tools._impl.apply_patch as _real
sys.modules[__name__] = _real
