
import math
from scipy.optimize import fsolve
import numpy as np

def repro():
    try:
        # z will be passed as a numpy array by fsolve even if initial_guess is scalar (sometimes)
        # or at least it treats it as vector.
        # Let's see if fsolve passes a scalar or array.
        equation = lambda z: z - math.floor(z)
        root = fsolve(equation, 0)
        print("fsolve with math.floor worked:", root)
    except Exception as e:
        print("fsolve with math.floor failed:", e)

    try:
        # Also check MAX
        equation_max = lambda z: z - max(5, z)
        root = fsolve(equation_max, 10)
        print("fsolve with max worked:", root)
    except Exception as e:
        print("fsolve with max failed:", e)

repro()
