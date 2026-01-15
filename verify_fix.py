
import math
from scipy.optimize import fsolve
import numpy as np
from utils.utils import solve_equation

def verify_utils_fix():
    print("Verifying utils.solve_equation...")
    try:
        # Replicating the call arguments that would cause issues if not fixed
        # yarn_memory_mb, spark_executor_memory_overhead_percent, spark_offheap_memory, num_executors_per_node, yarn_scheduler_minimum_allocation_mb
        # 16GB node, 4 executors -> 4096MB each
        result = solve_equation(16384, 0.10, 0, 4, 1024)
        print("utils.solve_equation worked:", result)
        
    except Exception as e:
        print("utils.solve_equation failed:", e)

verify_utils_fix()
