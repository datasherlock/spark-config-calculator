# MIT License
#
# Copyright (c) 2024 www.jeromerajan.com
#
# Author: Jerome Rajan
# Created: 2024
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.


import math
import streamlit as st
import pandas as pd
from scipy.optimize import fsolve
import numpy as np
import plotly.graph_objects as go
import plotly.express as px


def convert_to_megabytes(size_str):
    """Converts a size string with unit (k, m, g, t, p) to megabytes.

        Args:
            size_str (str): The size string with unit (e.g., "10g", "2048m").

        Returns:
            float: The size in megabytes.

        Raises:
            SystemExit: If the input size string format is invalid.
        """

    if size_str[-1].lower() == 'k':
        multiplier = 1024  # kilobytes
    elif size_str[-1].lower() == 'm':
        multiplier = 1048576  # megabytes
    elif size_str[-1].lower() == 'g':
        multiplier = 1073741824  # gigabytes
    elif size_str[-1].lower() == 't':
        multiplier = 1099511627776  # terabytes
    elif size_str[-1].lower() == 'p':
        multiplier = 1125899906842624  # petabytes
    else:
        st.error("Invalid size format. Please use 'k', 'm', 'g', 't', or 'p'.")
        exit(-1)

    numeric_value = float(size_str[:-1]) * multiplier / 1024 / 1024  # Convert to megabytes
    return numeric_value


def solve_equation(yarn_memory_mb, spark_executor_memory_overhead_percent, spark_offheap_memory, num_executors_per_node,
                   yarn_scheduler_minimum_allocation_mb):
    initial_guess = 0

    try:
        #old_spark_onheap_memory = int(fsolve(lambda z: z + max(384, p * z) - (x / y - m), initial_guess)[0])
        #print(f"old_spark_onheap_memory = {old_spark_onheap_memory}")

        memory_per_container_mb = yarn_memory_mb / num_executors_per_node  # x / y

        equation = lambda z: z - np.floor(
            (memory_per_container_mb -
             spark_offheap_memory -
             np.maximum(384, spark_executor_memory_overhead_percent * z)) /
            yarn_scheduler_minimum_allocation_mb
        ) * yarn_scheduler_minimum_allocation_mb

        spark_onheap_memory = fsolve(equation, initial_guess)[0]



    except ZeroDivisionError:
        st.error("Number of executors per node cannot be zero")
        exit(-1)
    return int(spark_onheap_memory)


def set_page_header_format():
    st.set_page_config(
        page_title="Spark Configuration Calculator",
        page_icon="🕵️",
        layout="wide",
        initial_sidebar_state="expanded"
    )

    st.markdown(
        """
            <style>
                div.block-container {
                    padding-top: 3rem;
                    padding-bottom: 1rem;
                }
            </style>""",
        unsafe_allow_html=True,
    )

    navbar = """
        <style>
            .navbar {
                background-color: #333;
                padding: 10px;
                color: white;
                text-align: center;
                margin-top: 10px;
                margin-bottom: 20px;
                border-radius: 5px;
            }
            .navbar a {
                color: white;
                text-decoration: none;
                padding: 10px;
            }
            .navbar a:hover {
                color: #ddd;
            }
        </style>
        <div class="navbar">
            <a href="https://www.jeromerajan.com" target="_blank">About</a>
            <a href="https://linkedin.com/in/jeromerajan" target="_blank">LinkedIn</a>
            <a href="https://medium.com/@datasherlock" target="_blank">Medium</a>
            <a href="https://github.com/datasherlock" target="_blank">Github</a>
            <a href="https://buymeacoffee.com/datasherlock" target="_blank">Buy me a coffee</a>
        </div>
    """
    st.markdown("<h1 style='text-align: center; margin-top: 0; padding-top: 0;'>Spark Configuration Calculator</h1>", unsafe_allow_html=True)
    st.markdown(navbar, unsafe_allow_html=True)

    # columns = st.columns(8)

    # with columns[2]:
    #     st.write("""<div style="width:100%;text-align:center;"><a href="https://www.jeromerajan.com" style="float:center"><img src="https://cdn0.iconfinder.com/data/icons/england-13/504/sherlock-holmes-detective-inspector-man-512.png" width="22px"></img></a></div>""", unsafe_allow_html=True)

    # with columns[3]:
    #     st.write("""<div style="width:100%;text-align:center;"><a href="https://linkedin.com/in/jeromerajan" style="float:center"><img src="https://cdn2.iconfinder.com/data/icons/social-media-applications/64/social_media_applications_14-linkedin-512.png" width="22px"></img></a></div>""", unsafe_allow_html=True)

    # with columns[4]:
    #     st.write("""<div style="width:100%;text-align:center;"><a href="https://medium.com/@datasherlock" style="float:center"><img src="https://cdn2.iconfinder.com/data/icons/social-icons-33/128/Medium-512.png" width="22px"></img></a></div>""", unsafe_allow_html=True)

    # with columns[5]:
    #     st.write("""<div style="width:100%;text-align:center;"><a href="https://github.com/datasherlock" style="float:center"><img src="https://cdn3.iconfinder.com/data/icons/social-media-2169/24/social_media_social_media_logo_github_2-512.png" width="22px"></img></a></div>""", unsafe_allow_html=True)

    st.markdown("""---""")
    #_, feedback, _ = st.columns(3)
    #feedback.markdown("""Share your feedback at [Github Repo Issues](https://github.com/datasherlock/spark-config-calculator/issues)""")


#@st.dialog("Recommendations")
def write_dataframe(df):
    st.dataframe(df["Spark Configurations"], use_container_width=True, hide_index=True)
    with st.expander("Click To View Detailed Explanations", expanded=False):
        styled_df = df.style.set_properties(
            **{
                'font-size': '10pt',  # Set font size
                'white-space': 'pre-wrap',  # Enable text wrapping
                'word-wrap': 'break-word'  # Ensure long words are wrapped
            }
        ).set_table_styles(
            [
                {"selector": "th", "props": [("text-align", "center"), ("font-size", "10pt")]},
                # Center header text and set font size
                {"selector": "td", "props": [("text-align", "left"), ("font-size", "10pt"), ("vertical-align", "top")]}
                # Align text to the left and top
            ]
        )
        # Display the styled DataFrame in Streamlit
        st.dataframe(df, hide_index=True, use_container_width=True)


@st.dialog("Submission Commands")
def job_submission_display_tabs(df_revised, cluster_name, region):
    spark_submit, dp_submit_spark, dp_submit_pyspark = construct_dataproc_submit_command(df_revised, cluster_name,
                                                                                         region)
    spark_submit_tab, dp_submit_spark_tab, dp_submit_pyspark_tab = st.tabs(
        ["Spark Submit Command", "Dataproc Submit Command", "Dataproc Pyspark Submit Command"])
    with spark_submit_tab:
        st.code(spark_submit, language="python")
    with dp_submit_spark_tab:
        st.code(dp_submit_spark, language="bash")
    with dp_submit_pyspark_tab:
        st.code(dp_submit_pyspark, language="bash")

    close = st.button("Close", key="close")
    if close:
        st.rerun()


def generate_spark_submit_command(spark_executor_cores, spark_executor_memory_overhead_percent, spark_memory_fraction,
                                  spark_memory_storage_fraction, spark_offheap_memory, spark_submit_deploy_mode,
                                  spark_executor_memory, num_executors):
    command = f'spark-submit --class {spark_submit_deploy_mode} --master yarn --deploy-mode {spark_submit_deploy_mode} \
        --executor-memory {int(spark_executor_memory)}m --executor-cores {spark_executor_cores} --num-executors {num_executors} \
            --conf spark.memory.fraction={spark_memory_fraction} --conf spark.memory.storageFraction={spark_memory_storage_fraction} \
                --conf spark.memory.offHeap.size={spark_offheap_memory} --conf spark.executor.memoryOverheadFactor={spark_executor_memory_overhead_percent} \
                    --conf spark.dynamicAllocation.initialExecutors={num_executors} --conf spark.dynamicAllocation.enabled=true ----conf spark.executor.extraJavaOptions="-XX:+UseG1GC"'

    return command


def create_recommendations_matrix(spark_executor_cores, spark_executor_memory_overhead_percent, spark_memory_fraction,
                                  spark_memory_storage_fraction, spark_offheap_memory, spark_submit_deploy_mode,
                                  spark_executor_memory, num_executors, spark_dynamicallocation_enabled):
    if spark_dynamicallocation_enabled == "true":
        executor_string = [f"spark.dynamicAllocation.maxExecutors={num_executors}",
                           "spark.dynamicAllocation.enabled=true"]
        executor_explanation = [f"Initial number of executors to run if dynamic allocation is enabled.", \
                                f"Whether to use dynamic resource allocation, which scales the number of executors registered with this application up and down based on the workload."]
    else:
        executor_string = [f"spark.executor.instances={num_executors}"]
        executor_explanation = [f"The number of executors to launch for this application."]

    return pd.DataFrame({
        'Spark Configurations': [
                                                f"spark.executor.memory={int(spark_executor_memory)}m",
                                                f"spark.executor.cores={spark_executor_cores}",
                                                f"spark.memory.fraction={spark_memory_fraction}",
                                                f"spark.memory.storageFraction={spark_memory_storage_fraction}",
                                                f"spark.memory.offHeap.size={spark_offheap_memory}",
                                                f"spark.executor.memoryOverheadFactor={spark_executor_memory_overhead_percent}",
                                                f"spark.submit.deployMode={spark_submit_deploy_mode}",
                                                f"spark.sql.adaptive.enabled=true",
                                                f"spark.serializer=org.apache.spark.serializer.KryoSerializer",
                                                f"spark.driver.memory={int(spark_executor_memory)}m",
                                                f"spark.driver.cores={spark_executor_cores}",
                                                f'spark.executor.extraJavaOptions="-XX:+UseG1GC"'
                                            ] + executor_string, 'Explanation': [
                                                                                    f"Amount of memory to use per executor process",
                                                                                    "The number of cores to use on each executor in Yarn.  \n  In standalone mode, this will equal all the cores in a node",
                                                                                    f"Fraction of (heap space - 300MB) used for execution and storage. The lower this is, the more frequently spills and cached data eviction occur. The purpose of this config is to set aside memory for internal metadata, user data structures, and imprecise size estimation in the case of sparse, unusually large records.",
                                                                                    f"Amount of storage memory immune to eviction, expressed as a fraction of the size of the region set aside by spark.memory.fraction. The higher this is, the less working memory may be available to execution and tasks may spill to disk more often",
                                                                                    f"The absolute amount of memory which can be used for off-heap allocation, in bytes unless otherwise specified. This setting has no impact on heap memory usage, so if your executors' total memory consumption must fit within some hard limit then be sure to shrink your JVM heap size accordingly. ",
                                                                                    f"Fraction of executor memory to be allocated as additional non-heap memory per executor process. This is memory that accounts for things like VM overheads, interned strings, other native overheads, etc. This tends to grow with the container size.",
                                                                                    f"Whether to run in client or cluster mode. Cluster mode will run the AM in a Yarn container while client mode will run the AM in the master node",
                                                                                    f"Adaptive Query Execution (AQE) is an optimization technique in Spark SQL that makes use of the runtime statistics to choose the most efficient query execution plan, which is enabled by default since Apache Spark 3.2.0",
                                                                                    f"This setting configures the serializer used for not only shuffling data between worker nodes but also when serializing RDDs to disk. This is recommended over the Java serializer",
                                                                                    f"Amount of memory to use for the driver process",
                                                                                    f"The number of cores to use on the driver process",
                                                                                    f"G1GC (Garbage-First Garbage Collector) is a low-pause, server-style GC designed for applications with large heap sizes. Useful in avoiding long GC pauses"
                                                                                ] + executor_explanation
    })


def memory_breakdown_guidance(total_yarn_memory_mb, memory_breakdown, storage_memory, execution_memory, user_memory,
                              total_memory_utilised, total_cores_utilised, total_physical_cores):
    with memory_breakdown:
        st.write(pd.DataFrame({
            'Memory Type': [
                f"""Storage Memory (in MiB) = {storage_memory}""",
                f"""Execution Memory (in MiB) = {execution_memory}""",
                f"User memory (in MiB) = {user_memory}",
                f"Reserved Memory (in MiB) = 300"
            ],
            'Explanation': [
                "Used for caching, broadcast variables, etc. Supports spilling to disk",
                """Used for intermediate data during shuffles, joins, etc. 
                    Disk spill supported. 
                    Can borrow space from Storage memory. May possibly end up with smaller storage space than initial calculations""",
                "Used to store data structures. Potential cause for OOMs",
                "Set aside a fixed amount of memory for non-storage, non-execution purposes"
            ]
        }))


def display_utilisation_scorecard(total_yarn_memory_mb, total_memory_utilised, total_cores_utilised,
                                  total_physical_cores, key):
    utilisation_container = st.container(border=True)
    title, memory, cpu = utilisation_container.columns(3)
    #title.markdown("<h5 style='text-align: center; vertical-align: middle;'>Utilisation Scorecard</h5>",
    #               unsafe_allow_html=True)

    submit_job_button = title.button("Submit Spark Job", key=key)
    memory.metric("Memory Utilisation", f"{total_memory_utilised}m",
                  f"{round((total_memory_utilised - total_yarn_memory_mb) / total_yarn_memory_mb * 100, 2)}%",
                  help="This is the total memory utilised by the containers scheduled by Yarn for the application. This includes offhead and overhead memory")
    cpu.metric("CPU Utilisation", f"{total_cores_utilised} vcores",
               f"{round((total_cores_utilised - total_physical_cores) / total_physical_cores * 100, 2)}%")
    return submit_job_button


def recommendations(num_workers, cores_per_node, reserve_core, total_yarn_memory_mb, spark_executor_cores,
                    spark_executor_memory_overhead_percent, spark_memory_fraction, spark_memory_storage_fraction,
                    spark_offheap_memory, spark_submit_deploy_mode, num_executors_per_node, spark_onheap_memory,
                    spark_num_executors, results, spark_dynamicallocation_enabled, cluster_name, region,
                    yarn_scheduler_minimum_allocation_mb):
    with results:
        if spark_num_executors > 0:

            df = create_recommendations_matrix(spark_executor_cores, spark_executor_memory_overhead_percent,
                                               spark_memory_fraction, spark_memory_storage_fraction,
                                               spark_offheap_memory, spark_submit_deploy_mode,
                                               spark_onheap_memory, spark_num_executors,
                                               spark_dynamicallocation_enabled)

            # submit_job = st.button("Submit Spark Job", key="default")
            # if submit_job:
            #    job_submission_display_tabs(df, cluster_name, region)
            # st.write(df)
        else:
            st.warning(
                "No executors can be allocated with the current configurations. Please tune the parameters")

        storage_memory = round((spark_onheap_memory - 300) *
                               spark_memory_storage_fraction * spark_memory_fraction, 2)
        execution_memory = round((spark_onheap_memory - 300) *
                                 spark_memory_fraction * (1 - spark_memory_storage_fraction), 2)
        user_memory = round(spark_onheap_memory -
                            (storage_memory + execution_memory) - 300, 2)

        total_container_size_mb = math.ceil(
            (spark_offheap_memory + max(384, spark_executor_memory_overhead_percent * spark_onheap_memory) +
             spark_onheap_memory) / yarn_scheduler_minimum_allocation_mb) * yarn_scheduler_minimum_allocation_mb

        total_memory_utilised = round(total_container_size_mb * num_executors_per_node * num_workers, 2)
        total_cores_utilised = spark_executor_cores * \
                               num_executors_per_node * num_workers
        total_physical_cores = (
                                       cores_per_node - 1) * num_workers if reserve_core == "Yes" else cores_per_node * num_workers

    return storage_memory, execution_memory, user_memory, total_memory_utilised, total_cores_utilised, total_physical_cores, df


def spark_executor_config(executor, num_workers, capacity_scheduler, yarn_cpu_vcores, yarn_memory_mb,
                          yarn_scheduler_minimum_allocation_mb):
    with executor:
        spark_executor_cores = st.number_input("spark.executor.cores (cores per executor)", 1, yarn_cpu_vcores, \
                                               help=""" 
                                                   - This is the number of parallel tasks in each executor (Recommended to keep under 5 for Yarn)  
                                                   - This defaults to 1 when using YARN and defaults to all available cores in a node when using standalone
                                                   """, value=min(yarn_cpu_vcores, 5))

        if yarn_cpu_vcores % spark_executor_cores != 0:
            if capacity_scheduler == 'Dominant Resource Calculator':
                st.warning(
                    f"Setting `spark.executor.cores` to {spark_executor_cores} will leave {yarn_cpu_vcores % spark_executor_cores} core/s per node unused & result in under-utilisation of CPU")

        spark_executor_memory_overhead_percent = (
                st.number_input("spark.executor.memoryOverheadFactor %", 0, 100, value=6,
                                help="""6%-10% ideally. Allocate more as executor size increases. This is done as non-JVM tasks need more non-JVM heap space and such tasks commonly fail with "Memory Overhead Exceeded" errors.""") / 100)
        spark_memory_fraction = st.number_input("spark.memory.fraction", value=0.6,
                                                help="The default is 0.6 in Spark 3.x. Recommended to use the default")
        spark_memory_storage_fraction = st.number_input("spark.memory.storageFraction", value=0.5,
                                                        help="The default is 0.5 in Spark 3.x. Recommended to use the default")
        spark_offheap_memory = st.number_input("spark.memory.offHeap.size (in MB)", value=0,
                                               help="The absolute amount of memory which can be used for off-heap allocation")

        spark_submit_deploy_mode = st.selectbox("spark.submit.deployMode", options=["client", "cluster"], help=""" \
                                                    - The default mode in Dataproc is `client`
                                                    - `client` mode will schedule the driver and AM on the master node
                                                    - Using the `cluster` mode will mean that the AM will be scheduled in one of the worker nodes
                                                    - One executor will be reserved for the AM in cluster mode. `n-1` executors will be available for actual processing
                                                    - In the `cluster` mode, the Spark driver runs the job in the spark-submit process, and Spark logs are sent to the Dataproc job driver.
                                                    - In the `client` mode, the Spark driver runs the job in a YARN container. Spark driver logs are not available to the Dataproc job driver.
                                                    - This is a nice matrix to understand the different implications of this property on logging behavior - https://cloud.google.com/dataproc/docs/guides/dataproc-job-output#spark_driver_logs
                                                    """)

        spark_dynamicallocation_enabled = st.selectbox("spark.dynamicAllocation.enabled", options=["true", "false"])

        num_executors_per_node_cores = yarn_cpu_vcores / spark_executor_cores
        num_executors_per_node = math.floor(num_executors_per_node_cores)

        spark_onheap_memory = solve_equation(yarn_memory_mb, spark_executor_memory_overhead_percent,
                                             spark_offheap_memory, num_executors_per_node,
                                             yarn_scheduler_minimum_allocation_mb)
        #print(f"spark_onheap_memory: {spark_onheap_memory}")
        spark_num_executors = max(0,
                                  num_executors_per_node * num_workers) if spark_submit_deploy_mode == "client" else max(
            0, num_executors_per_node * num_workers) - 1

    return spark_executor_cores, spark_executor_memory_overhead_percent, spark_memory_fraction, spark_memory_storage_fraction, spark_offheap_memory, spark_submit_deploy_mode, num_executors_per_node, spark_onheap_memory, spark_num_executors, spark_dynamicallocation_enabled


def node_config(node, num_workers, capacity_scheduler):
    with node:

        total_ram_per_node = st.number_input("Total RAM per node in GB", value=16,
                                             help="This is the total physical RAM available per node")
        cores_per_node = st.number_input("Cores per node", 1, 100, value=4)
        os_memory_percentage = st.number_input("Percentage of memory to leave for the OS", value=20, help="""Default 
        is 20%. Dataproc sets this value to 80-90% of the total memory depending on the machine type""")
        yarn_memory_mb = math.floor(st.number_input("yarn.nodemananger.resource.memory-mb",
                                                    value=total_ram_per_node * 1024 - total_ram_per_node * 1024 * os_memory_percentage / 100,
                                                    help="""
                                        - Provide the value of yarn.nodemananger.resource.memory-mb property in the `yarn-site.xml` file
                                        - Dataproc sets this value to 80-90% of the total memory depending on the machine type
                                         """))

        yarn_scheduler_minimum_allocation_mb = st.number_input("yarn.scheduler.minimum-allocation-mb", value=1, help="""
                                                            - This controls the minimum memory in MB that the scheduler can allocate
                                                            - This property acts like a step size while creating Yarn containers
                                                            - The default value is 1 MiB in Dataproc
                                                            - This value can be modified in the `yarn-site.xml` file
                                                            - e.g., if yarn.scheduler.minimum-allocation-mb=2048 and the spark.executor.memory + overhead is 2049m, then \
                                                               the actual container size allocated by Yarn will be ceil(2049/2048)*2048 = 4096m
                                                            """)
        yarn_cpu_vcores = cores_per_node
        reserve_core = st.radio("Reserve 1 core for OS daemon? Recommended if you are using YARN.", ["Yes", "No"])
        if capacity_scheduler == "Dominant Resource Calculator":
            oversubscribe_cpu = st.checkbox("Do you want to oversubscribe CPU?", help="""
                                            - This number can be greater than the actual vcores to oversubscribe the CPU.
                                            - It is recommended to reserve 1 core per node required for OS/Hadoop daemons
                                            - This property will take effect only when the DominantResourceCalculator is used
                                            - Read my blog at https://medium.com/better-programming/understanding-cpu-oversubscription-in-dataproc-hadoop-95eb92e4f45d    """)
            if oversubscribe_cpu:
                st.markdown("""
                                - This property can be set/modified in the `yarn-site.xml` file. The property is `yarn.nodemanager.resource.cpu-vcores` 
                                - Learn more at https://medium.com/better-programming/understanding-cpu-oversubscription-in-dataproc-hadoop-95eb92e4f45d
                                - Oversubscribe with caution since CPU is a finite resource. 
                                """)
                yarn_cpu_vcores = st.number_input(f"YARN CPU vCores", value=cores_per_node, disabled=False,
                                                  help="1 core should be reserved for OS daemons")
            else:
                yarn_cpu_vcores = st.number_input(f"YARN CPU vCores", value=cores_per_node, disabled=True,
                                                  help="1 core should be reserved for OS daemons")

        yarn_cpu_vcores = yarn_cpu_vcores - 1 if reserve_core == "Yes" else yarn_cpu_vcores
        #yarn_memory_gb = (1 - percent_ram_for_os/100) * total_ram_per_node
        #yarn_memory_mb = convert_to_megabytes(f"{yarn_memory_gb}g")
        total_yarn_memory_mb = yarn_memory_mb * num_workers
    return cores_per_node, yarn_cpu_vcores, reserve_core, yarn_memory_mb, total_yarn_memory_mb, yarn_scheduler_minimum_allocation_mb


def cluster_configs(cluster):
    with cluster:
        container_configs = st.container(border=True)
        num_workers = container_configs.number_input("Enter number of worker nodes", 2, 100,
                                                     help="Managed Spark clusters like Dataproc require at least 2 worker nodes")
        cluster_name = container_configs.text_input("Enter cluster name", value="demo-cluster")
        region = container_configs.text_input("Enter GCP region", value="us-central1")

        scheduler_help_notes = """
                            - This property is set in the capacity-scheduler.xml file.  
                            ``` 
                                <name>yarn.scheduler.capacity.resource-calculator</name>
                                <value>org.apache.hadoop.yarn.util.resource.DominantResourceCalculator</value>
                            ```  
                            - 
                            ```
                                    <name>yarn.scheduler.capacity.resource-calculator</name>
                                    <value>org.apache.hadoop.yarn.util.resource.DefaultResourceCalculator</value>
                            ```
                            - Using the `DominantResourceCalculator` means that the capacity scheduler will consider - the available YARN memory & the YARN cpu-vcores while scheduling containers. This is especially recommended  if the workloads are CPU bound. You may observe some under-utilization of memory if the Memory to CPU ratio is high.
                            - Using the `DefaultResourceCalculator` means that the capacity scheduler will consider ONLY the available YARN memory while scheduling containers.  It leaves the responsibility of managing CPU resources to the operating system and the underlying hardware. If the workloads are CPU bound, it is recommended to use the `DominantResourceCalculator`
                            """
        capacity_scheduler = container_configs.selectbox("Capacity Scheduler", options=["Dominant Resource Calculator",
                                                                                        "Default Resource Calculator"],
                                                         help=scheduler_help_notes)

    return num_workers, capacity_scheduler, cluster_name, region


def set_footer():
    diagrams, links = st.tabs(["Handy diagrams", "Reference links"])
    with diagrams:
        st.image("https://spark.apache.org/docs/latest/img/cluster-overview.png")

    with links:
        st.markdown(""" \
                    - https://spark.apache.org/docs/3.5.0/tuning.html)
                    """)


def construct_dataproc_submit_command(df, cluster_name, region):
    """
    Construct a Dataproc job submission command from a DataFrame with Spark configurations.

    Parameters:
    - df: DataFrame with columns "Recommended Spark Configurations" and "Explanation".
    - cluster_name: Name of the Dataproc cluster.
    - region: Region where the Dataproc cluster is located.
    - main_class: Main class for the Spark application (optional).
    - jar_path: Path to the JAR file for the Spark application (optional).

    Returns:
    - str: Dataproc job submission command.
    """
    # Extract configurations from the DataFrame
    configurations = df["Spark Configurations"]

    # Construct the Spark-submit command
    spark_submit_command = """./bin/spark-submit --class <main class> \\ \n --master yarn \\\n"""

    for config in configurations:
        spark_submit_command += f" --conf {config} \\\n"

    spark_submit_command += f" <app jar path>"

    properties = ', \\\n'.join(configurations)
    # Construct the Dataproc job submission command
    dataproc_spark_submit_command = f"""gcloud dataproc jobs submit spark \\
    --cluster {cluster_name} \\
    --region {region} \\
    --properties {properties} \\
    --class <main_class> <jar_path>"""
    dataproc_pyspark_submit_command = f"""gcloud dataproc jobs submit pyspark <script_path> \\
    --cluster {cluster_name} \\
    --region {region}  \\
    --properties \\
    {properties} \\
    -- <args>"""

    return spark_submit_command, dataproc_spark_submit_command, dataproc_pyspark_submit_command


def render_memory_breakdown_visual(total_yarn_memory_mb):
    ctr_yarn_memory_mb = st.container(border=True)
    ctr_spark_executor_memory = ctr_yarn_memory_mb.container(border=True)
    ctr_shuffle_memory_fraction = st.container(border=True)
    ctr_spark_memory_fraction = st.container(border=True)
    ctr_spark_executor_memory_overhead = st.container(border=True)

    ctr_yarn_memory_mb.write(f"yarn.nodemanager.resource.memory-mb = {total_yarn_memory_mb}m")
    ctr_spark_executor_memory.write(f"{total_yarn_memory_mb}m")


def calculate_executor_size():
    st.subheader("Spark Executor Memory Calculator")

    # Inputs from the user
    data_size = st.number_input("Enter total input data size (in GB):", min_value=0.1, value=100.0)
    num_executors = st.number_input("Enter the number of executors:", min_value=1, value=50)
    cores_per_executor = st.number_input("Enter the number of cores per executor:", min_value=1, value=4)
    data_expansion_factor = st.slider("Estimated data expansion factor (due to joins, shuffles, etc.):", min_value=1.0,
                                      max_value=5.0, value=3.0)
    overhead_percentage = st.slider("Memory overhead percentage:", min_value=0, max_value=50, value=10)
    target_partition_size_mb = st.slider("Target partition size (in MB):", min_value=64, max_value=512, value=256)

    # Calculation based on assumptions
    total_data_processed = data_size * data_expansion_factor  # Total data after expansion
    target_partition_size_gb = target_partition_size_mb / 1024  # Convert MB to GB
    num_partitions = total_data_processed / target_partition_size_gb  # Calculate number of partitions

    memory_per_executor_gb = total_data_processed / num_executors  # Initial memory per executor
    memory_with_overhead_gb = memory_per_executor_gb * (1 + overhead_percentage / 100)  # Add overhead

    # Display results
    st.header("Calculation Results")
    st.write(f"Total data processed after expansion: {total_data_processed:.2f} GB")
    st.write(f"Estimated number of partitions: {num_partitions:.0f}")
    st.write(f"Initial memory per executor (before overhead): {memory_per_executor_gb:.2f} GB")
    st.write(f"Memory per executor with overhead: {memory_with_overhead_gb:.2f} GB")

    st.header("Detailed Explanation")
    st.write("""
    The calculation of Spark executor memory is based on the following assumptions and inputs provided:

    1. **Data Size**: The size of the input data is directly proportional to the memory required. Larger data requires more memory.

    2. **Data Expansion Factor**: Operations like joins, shuffles, and aggregations can increase the size of data being processed, hence the expansion factor is applied. This accounts for intermediate data that must also be stored in memory.

    3. **Target Partition Size**: This determines how data is divided across partitions. Smaller partitions increase parallelism but can lead to more overhead. A balance is typically chosen based on the job's needs.

    4. **Number of Executors**: The data is distributed across executors. The memory requirement per executor is calculated based on how much data each executor will process.

    5. **Overhead**: A percentage of the memory is added as overhead to account for JVM and other Spark-related overheads like shuffling and data serialization.

    **Key Assumptions:**
    - Each partition should fit comfortably into the memory of an executor.
    - The number of partitions should be at least 2-4 times the number of executor cores for optimal parallelism.
    - Overhead is typically around 10% of the calculated memory.

    **Recommendations:**
    - Adjust the target partition size or data expansion factor based on the specific nature of your job.
    - Monitor your Spark job's performance and adjust memory allocation if you encounter issues like out-of-memory errors or excessive garbage collection.
    """)


@st.dialog("Detailed Explanation")
def workload_details_explanation(complexity_factor, executor_obj, exp_num_executors, input_data_size):
    st.markdown(f"""
        ##### Details

        1. **Executor Configuration**:
           - You can pack a maximum of **{exp_num_executors} executors** at one time.
           - Each executor is configured with **{executor_obj.spark_executor_cores} cores**.

        2. **Input Data Distribution**:
           - The total input data volume is **{input_data_size} GiB**.
           - Each executor will process approximately **{input_data_size / exp_num_executors:.2f} GiB**, assuming a balanced distribution of data.

        3. **Complexity and Memory Requirements**:
           - The **complexity factor** influences additional memory usage. Considering this, each executor will handle approximately **{(input_data_size / exp_num_executors) * complexity_factor:.2f} GiB**.
           - Including the **overhead factor** of **{executor_obj.spark_executor_memory_overhead_percent * 100}%**, you will need approximately **{(input_data_size / exp_num_executors) * complexity_factor * (1 + executor_obj.spark_executor_memory_overhead_percent):.2f} GiB** of memory per executor.

        4. **Partitioning Strategy**:
           - You can work with **{exp_num_executors * executor_obj.spark_executor_cores} partitions** at a minimum.
           - Based on [Spark's best practices](https://spark.apache.org/docs/latest/rdd-programming-guide.html#parallelized-collections), it is recommended to target **2-4 partitions per core**.
           - This means you could optimize for up to **{exp_num_executors * executor_obj.spark_executor_cores * 4} partitions**, depending on CPU utilization.
           - Multiple partitions per core help ensure that each core remains busy, reducing idle time and improving overall resource utilization.
        """)


# Helper to generate file sizes from log-normal and scale them to fit total volume
def generate_file_sizes_from_log_normal(min_file_size, max_file_size, total_data_size, file_count):
    # Estimate mean and sigma for log-normal based on min/max (adjust sigma as needed)
    mean_file_size = (min_file_size + max_file_size) / 2
    sigma = 0.5  # Adjust for more/less variance

    # Generate log-normal distributed file sizes
    file_sizes = np.random.lognormal(mean=np.log(mean_file_size), sigma=sigma, size=file_count)

    # Clip file sizes to stay within min/max bounds
    file_sizes = np.clip(file_sizes, min_file_size, max_file_size)

    # Scale the file sizes to match the total volume
    total_generated_size = sum(file_sizes)
    scaling_factor = total_data_size / total_generated_size
    scaled_file_sizes = file_sizes * scaling_factor

    return scaled_file_sizes


def generate_file_sizes_from_equal_distribution(total_data_size, file_count):
    # Divide the total data size evenly among the file count
    print(total_data_size)
    file_sizes = np.full(file_count, total_data_size / file_count)
    return file_sizes


@st.dialog("Workbook")
def file_type_workbook():
    input_data_size_raw = st.text_input("What is the total size of the data you are going to process?", value='1t',
                                    help='e.g. 2048m, 2g, 1t, 1p', key="file_type_workbook")
    input_data_size = convert_to_megabytes(input_data_size_raw)
    input_data_file_count = st.number_input("""How many files is the source data split into? """, step=1, value=10,
                                            min_value=1)
    max_partition_bytes = st.number_input("What is the the value of `spark.sql.files.maxPartitionBytes`?",
                                          value=134217728, min_value=1, step=134217728,
                                          help="""This value should be in Bytes. Default is 134217728 (128 MB). 128 MB is a good starting point.
256 MB to 512 MB is generally recommended for larger datasets or more powerful clusters.
Increase carefully beyond 512 MB only if your cluster is well-provisioned and the job is large and complex.""")
    st.info(f"""That's {max_partition_bytes / 1048576} MB """)
    open_cost_in_bytes = st.number_input("What is the value of `spark.files.openCostInBytes`?", value=4194304, min_value=0, step=1048576, help="The estimated cost to open a file, measured by the number of bytes could be scanned at the same time. The default is 4MB.")
    
    distribution = st.radio("Select distribution of file sizes", options=["Normal", "Equal"], horizontal=True)
    
    file_sizes = []
    
    if distribution == "Normal":
        # Input min and max file sizes
        min_file_size = st.number_input("Minimum simulated file size (MB)", value=32, min_value=1,
                                        help="Minimum possible file size")
        max_file_size = st.number_input("Maximum simulated file size (MB)", value=512, min_value=1,
                                        help="Maximum possible file size")

        # Generate file sizes based on log-normal distribution
        file_sizes = generate_file_sizes_from_log_normal(min_file_size, max_file_size, input_data_size,
                                                         input_data_file_count)
    else:
        file_sizes = np.full(input_data_file_count, input_data_size / input_data_file_count)

    if st.button("Simulate Partitions"):
        # Simulation Logic
        # Spark Partition Logic:
        # 1. Total Bytes = sum(file_sizes) + (num_files * openCostInBytes)
        # 2. Bytes Per Partition = max(maxPartitionBytes, TotalBytes / defParalleism) -- simplified here to just packing logic
        
        # We will simulate the packing:
        # Iterate files, if file > maxPartitionBytes -> Split it.
        # If file < maxPartitionBytes -> Pack it until next file doesn't fit (considering openCost).
        
        partitions = []
        current_partition_size = 0
        
        max_partition_bytes_mb = max_partition_bytes / 1024 / 1024
        open_cost_mb = open_cost_in_bytes / 1024 / 1024
        
        for file_size in file_sizes:
            # If a single file is huge, it gets splitted
            if file_size > max_partition_bytes_mb:
                # Close current partition if it has data
                if current_partition_size > 0:
                    partitions.append(current_partition_size)
                    current_partition_size = 0
                    
                # Split this huge file
                # It will be split into N partitions of max_partition_bytes
                # The remainder will start a new partition or stand alone
                num_splits = math.ceil(file_size / max_partition_bytes_mb)
                for _ in range(num_splits - 1):
                    partitions.append(max_partition_bytes_mb)
                
                # The remainder logic is tricky in Spark, but essentially:
                remainder = file_size % max_partition_bytes_mb
                if remainder == 0:
                    partitions.append(max_partition_bytes_mb)
                else:
                    # The remainder starts a new packing bucket (effectively)
                    current_partition_size = remainder + open_cost_mb
            
            else:
                # Small file, try to pack
                file_cost = file_size + open_cost_mb
                
                if current_partition_size + file_cost > max_partition_bytes_mb:
                    # Determine overfill
                    if current_partition_size > 0:
                        partitions.append(current_partition_size)
                    current_partition_size = file_cost
                else:
                    current_partition_size += file_cost
        
        # Append last partition
        if current_partition_size > 0:
            partitions.append(current_partition_size)
            
        # Analysis
        num_partitions = len(partitions)
        avg_size = np.mean(partitions) if partitions else 0
        
        st.divider()
        st.subheader("Simulation Results")
        
        col1, col2, col3 = st.columns(3)
        col1.metric("Estimated Partitions", f"{num_partitions}")
        col2.metric("Avg Partition Size", f"{avg_size:.2f} MB")
        col3.metric("Max Partition Bytes", f"{max_partition_bytes_mb:.0f} MB")
        
        # Historgram
        import plotly.express as px
        fig = px.histogram(x=partitions, nbins=30, labels={'x': 'Partition Size (MB)', 'y': 'Count'}, title="Distribution of Partition Sizes")
        fig.update_layout(bargap=0.1)
        st.plotly_chart(fig, use_container_width=True)
        
        # Explain OpenCost impact
        total_open_cost_overhead = input_data_file_count * open_cost_mb
        st.info(f"""
            **Parameter Impact:**
            - **OpenCostInBytes:** Added a virtual overhead of **{total_open_cost_overhead:.1f} MB** total to the packing logic ({open_cost_mb:.1f} MB per file).
            - This ensures small files don't get packed too tightly, preserving parallelism.
        """)

    # Calculate the safe partition size based on memory fraction
    # safe_partition_size = (executor_obj.spark_memory_fraction * executor_obj.spark_onheap_memory * 1024 * 1024) / executor_obj.spark_executor_cores

    #if max_partition_bytes > safe_partition_size:
    #    st.warning(
    #        f"""The value of `spark.sql.files.maxPartitionBytes` is higher than the safe partition size of {safe_partition_size} bytes. Please reduce the value""")

    # Determine the final partition size considering both max_partition_bytes and executor memory
    # final_max_partition_size = min(max_partition_bytes, safe_partition_size) / 1024 / 1024

    # Calculate the number of partitions per file
    partitions_per_file = [math.ceil(file_size / (max_partition_bytes/1024/1024)) for file_size in file_sizes]
    num_partitions_for_read = sum(partitions_per_file)

    file_sizes_delim_list = [f"{round(file_size,2)} MB" for file_size in file_sizes]

    st.info(f"""
            - Partitions per file is calculated as  
            `ceil(file_size / spark.sql.files.maxPartitionBytes)`
            - From the below distribution, the generated sample will have {num_partitions_for_read} partitions
        """)
    st.table({
        "File": [idx + 1 for idx in range(input_data_file_count)],
        "File Size": file_sizes_delim_list,
        "Number of partitions": partitions_per_file
    })



@st.dialog("Database Source")
def db_bigquery_workbook(executor_obj, input_data_size):
    # For BigQuery, allow setting the number of partitions explicitly
    bq_partitions = st.number_input("How many partitions does the BigQuery source have?", step=1, value=50,
                                    min_value=1,
                                    help="This refers to how the BigQuery table is partitioned (e.g., by date).")

    min_parallelism_based_on_cores = 3 * executor_obj.total_cores_utilised

    minimum_parallelism = st.number_input(
        "What's the `preferredMinParallelism` you want Spark to use to read the data from BQ?",
        help="The preferred minimal number of partitions to split the data into. "
             "Actual number may be less if BigQuery deems the data small enough. "
             "If there are not enough executors to schedule a reader per partition, some partitions may be empty."
             "Defaults to the smallest of 3 times the application's default parallelism and maxParallelism.",
        value=min_parallelism_based_on_cores,
        min_value=1)

    # Input for parallelism or read parallelism
    maximum_parallelism = st.number_input(
        "What is the `maxParallelism` set to in the spark-bq connector configuration?",
        help="""The default is the larger of preferredMinParallelism or 20,000 as per https://github.com/GoogleCloudDataproc/spark-bigquery-connector?tab=readme-ov-file#properties""",
        step=1,
        value=max(minimum_parallelism, 20000),
        min_value=minimum_parallelism)

    num_spark_partitions = min(minimum_parallelism, maximum_parallelism)

    max_partition_size = (input_data_size / num_spark_partitions)

    st.info(f"""Partition size per read is set to {max_partition_size} GB""")
    if st.button("Submit"):
        # Store the configuration in session state for further use
        st.session_state.bq_source_details = {
            "max_partition_size": max_partition_size,
            "clicked": False
        }
        st.rerun()


def get_latest_object(executor_obj, revised_executor_obj, revise_executor_memory):
    return revised_executor_obj if revise_executor_memory else executor_obj


def configure_workload():
    input_data_size_raw = st.text_input("What is the total size of the data you are going to process?", value='1t',
                                        help='e.g. 2048m, 2g, 1t, 1p')

    disk_spill_sensitivity_factor = st.number_input(
         "What percentage of the input volume are you willing to spill to disk",
         help="""You can start with 0-10% for very performance sensitive workloads and tune upwards for general workloads""",
         min_value=0, max_value=100, value=10, step=10) / 100

    expected_partition_size = st.number_input("What is your expected partition/task size?",
                                              value=134217728, min_value=1, step=134217728,
                                              help="""
                                              - 128 MB is a good starting point. 
                                              - 256 MB to 512 MB is generally recommended for larger datasets or more powerful clusters.
                                              - Increase carefully beyond 512 MB only if your cluster is well-provisioned and the job is large and complex. 
                                              - Exceeding 1GB is not a good idea since it means you are overburdening executors and reducing parallelism
                                              - For file sources, the block or partition sizes can be controlled using `spark.sql.files.maxPartitionBytes`
                                              """) / 1024

    expected_partition_size = convert_to_megabytes(str(expected_partition_size) + 'k')
    input_data_size = convert_to_megabytes(input_data_size_raw)

    if st.button("Learn About Partitioning With File Sources"):
        file_type_workbook()

    #input_data_size_in_memory = input_data_size * (1 - disk_spill_sensitivity_factor)

    tasks_to_core_ratio = st.slider("The Tasks/Partitions to Executor Cores Ratio you are aiming for", 1, 1, 4,
                                    help="""
                            - If there is no skewness between the partitions, then set this ratio to 1 so that there are exactly as many tasks as there are cores
                            - If you expect skewness or you you have an over-provisioned cluster or there are other unknowns that may cause some partitions or tasks
                            to finish earlier than others, then increase the ratio beyond 1.    
                            - A higher ratio also means you can aim for smaller partitions which help in further balancing skewness at the cost of some scheduling overheads
                            - **Optimal Ratio Range:** It is recommended to maintain a partition-to-core ratio between 2 and 4 for optimal performance. 
                            Ratios outside this range can lead to potential performance issues:
                            - **Ratio Below 2:** A ratio below 2 may indicate that there are too few partitions relative to the available cores. 
                            This can result in under-utilization of the cluster's resources, causing tasks to complete more slowly due to insufficient parallelism.
                            - **Ratio Above 4:** A ratio above 4 suggests there are too many partitions relative to the available cores. 
                            This could lead to excessive task scheduling overhead, increased I/O operations, and inefficient resource utilization.

                            | **Metric**                | **2 Tasks per Core**             | **>2 and <4 Tasks per Core**             |
                            |---------------------------|----------------------------------|----------------------------------|
                            | **Parallelism**            | Moderate parallelism, fewer tasks | Higher parallelism, more tasks   |
                            | **Task Size**              | Larger tasks, fewer partitions   | Smaller tasks, more partitions   |
                            | **Scheduling Overhead**    | Lower                           | Higher                          |
                            | **Fault Tolerance**        | Fewer tasks to retry if one fails | More granular recovery           |
                            | **Load Balancing**         | Moderate                        | Better for uneven workloads      |
                            | **Resource Utilization**   | Efficient for CPU-heavy jobs     | Better for IO-bound jobs         |
    """)


    if_joins = st.radio("Do you have any complex joins or aggregations that result in shuffling?",
                        options=["Yes", "No"])
    if_cache = st.radio("Are you caching or persisting data?", options=["Yes", "No"])
    if_others = st.radio("Does your job have multiple reshuffling operations or is very complex overall?",
                         options=["Yes", "No"])

    if_join_factor = 1.2 if if_joins == "Yes" else 0
    if_cache_factor = 0.4 if if_cache == "Yes" else 0
    if_others_factor = 0.4 if if_others == "Yes" else 0
    complexity_factor = if_join_factor + if_cache_factor + if_others_factor + 1

    return input_data_size, tasks_to_core_ratio, complexity_factor, expected_partition_size, disk_spill_sensitivity_factor
