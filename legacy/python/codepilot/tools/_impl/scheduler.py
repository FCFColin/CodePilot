import sys
import codepilot_tools._impl.scheduler as _real
sys.modules[__name__] = _real
